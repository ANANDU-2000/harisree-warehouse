"""Live talk: one-time key, minutes, and the form the voice fills. A spoken yes saves only what was just read out."""
from __future__ import annotations

import secrets
import time
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.database import get_db
from app.deps import get_current_user, require_membership
from app.middleware.rate_limit import SlidingWindowLimiter
from app.models import AgentPendingAction, CatalogItem, Membership, User
from app.routers.agent_tools import REGISTRY, ScreenIn, _ctx, _enforce_cap, _http
from app.services import agent_actions as A
from app.services import live_voice as L
from app.services.agent_reports import amount, num
from app.services.staff_view import should_redact_financials
from app.services.tool_registry import ToolContext, ToolError, _Pending

router = APIRouter(prefix="/v1/businesses/{business_id}/agent", tags=["agent"])

_START_LIMITER = SlidingWindowLimiter(max_requests=60, window_seconds=3600.0)
ODD_PRICE = 5.0  # this many times more or less than last time needs a tap
MIN_READ_S = 1.0  # a yes sooner than this after the form was ready cannot be an answer to the read-back
UNDO_S = 20  # the button shows for 10 seconds; the rest is for a slow connection
VOICE_TOOLS = {"voice:create_purchase": "create_purchase", "voice:record_physical_count": "record_physical_count"}
UNDO_TOOL = "voice:undo_purchase"

Member = Annotated[Membership, Depends(require_membership)]
Me = Annotated[User, Depends(get_current_user)]
Db = Annotated[AsyncSession, Depends(get_db)]


class StartIn(BaseModel):
    screen: ScreenIn | None = None


class BeatIn(BaseModel):
    session_id: uuid.UUID


class FormIn(BaseModel):
    draft: dict[str, Any] = Field(default_factory=dict)  # what is on the screen
    said: dict[str, Any] = Field(default_factory=dict)  # what the person just said


class CountIn(BaseModel):
    item: str = Field(min_length=1, max_length=200)
    qty: float = Field(ge=0, le=10_000_000)


class YesIn(BaseModel):
    code: str = Field(min_length=8, max_length=200)
    heard: str = Field(default="", max_length=500)
    draft: dict[str, Any] | None = None  # the form as it is on the screen now


class UndoIn(BaseModel):
    code: str = Field(min_length=8, max_length=200)


def _may(name: str, ctx: ToolContext) -> bool:
    if name == "create_purchase" and should_redact_financials(ctx.role):
        return False  # the form shows last and saved prices, which staff must not hear; they use the purchase page
    try:
        REGISTRY._get(name, ctx)
        return True
    except ToolError:
        return False


@router.get("/live-time")
async def live_time(business_id: uuid.UUID, m: Member, db: Db):
    cfg = get_settings()
    return {"on": bool(cfg.live_voice_model), "seconds_left": await L.seconds_left(db, m.user_id, cfg.live_voice_minutes_per_day)}


@router.post("/live-token")
async def live_token(business_id: uuid.UUID, body: StartIn, m: Member, user: Me, db: Db):
    """A key for one talk. ``{"on": false}`` = use record-and-send instead (no key, or Google is not reachable)."""
    from app.services.llm_failover import resolve_provider_keys

    _enforce_cap(_START_LIMITER, user)
    cfg = get_settings()
    key = (await resolve_provider_keys(cfg, db, business_id)).get("gemini") if cfg.live_voice_model else None
    if not key:
        return {"on": False}
    left = await L.seconds_left(db, m.user_id, cfg.live_voice_minutes_per_day)
    if left < L.MIN_START_S:
        raise HTTPException(429, {"code": "live_limit", "message": "Your live voice time for today is used. You can still type, and it starts again tomorrow."})
    ctx = _ctx(business_id, m, db, user)
    money = not should_redact_financials(m.role) and bool(m.role == "owner" or ctx.permissions.get("reports_access"))
    buy, count = _may("create_purchase", ctx), _may("record_physical_count", ctx)
    items, suppliers = await L._names(db, business_id, with_suppliers=buy)
    system = L.instructions(
        name=(user.name or "").split(" ")[0], role=m.role, items=items, suppliers=suppliers, money=money, screen=body.screen.for_ai() if body.screen else None,
    )
    token = await L.one_time_key(key, L.setup(cfg.live_voice_model, cfg.live_voice_name, system, L.tools_for(buy, count, money)), left)
    if token is None:
        return {"on": False}
    sid = await L.open_session(db, business_id, m.user_id, cfg.live_voice_model)
    return {"on": True, "token": token, "url": L.SOCKET_URL, "model": f"models/{cfg.live_voice_model}", "session_id": str(sid), "seconds_left": left}


@router.post("/live-beat")
async def live_beat(business_id: uuid.UUID, body: BeatIn, m: Member, db: Db):
    if not await L.beat(db, m.user_id, body.session_id):
        raise HTTPException(404, "session_not_found")
    return {"seconds_left": await L.seconds_left(db, m.user_id, get_settings().live_voice_minutes_per_day)}


# ------------------------------------------------------------------ fill, read back, save

async def _hold(ctx: ToolContext, tool: str, args: dict[str, Any]) -> str:
    """Keep exactly what will be read out. A newer one replaces the older, so only the last read-back can be saved."""
    await ctx.db.execute(
        delete(AgentPendingAction).where(
            AgentPendingAction.business_id == uuid.UUID(ctx.business_id), AgentPendingAction.user_id == uuid.UUID(ctx.user_id),
            AgentPendingAction.tool.in_(list(VOICE_TOOLS)) if tool != UNDO_TOOL else AgentPendingAction.tool == UNDO_TOOL,
        )
    )
    code = secrets.token_urlsafe(16)
    await ctx.store.put(code, _Pending(tool=tool, args={**args, "held_at": time.time()}, business_id=ctx.business_id, user_id=ctx.user_id, expires_at=0), 0)
    return code


def _odd_price(card: dict[str, Any]) -> str | None:
    for ln in card["lines"]:
        last, rate = ln.get("last_rate") or {}, ln.get("rate")
        if not rate:
            continue
        kg = float(ln.get("kg_per_bag") or 0)
        now_kg = rate if ln["unit"] == "kg" or ln.get("rate_basis_key") == "per_kg" else (rate / kg if ln["unit"] == "bag" and kg else None)
        was = last.get("per_kg") if now_kg and last.get("per_kg") else (last.get("rate") if last.get("unit") == ln["unit"] and ln.get("rate_basis_key") != "per_kg" else None)
        now = now_kg if now_kg and last.get("per_kg") else rate
        if was and (now > was * ODD_PRICE or now < was / ODD_PRICE):
            return ln["item"]["name"]
    return None


def _rs(v: Any) -> str:
    return f"₹{num(v)}"  # with paise when there are any: a rate is never rounded


_ASK = {
    "supplier": ("the supplier", "supplier ആരാണ്"), "item": ("the item", "ഏത് ഐറ്റം"), "qty": ("how many", "എത്ര എണ്ണം"), "unit": ("bag, box or kg", "bag ആണോ kg ആണോ"),
    "rate": ("the rate", "rate എത്ര"), "rate_basis": ("whether the rate is per bag or per kg", "rate ഒരു bag-നാണോ kg-നാണോ"), "date": ("the date", "തീയതി"),
    "broker": ("which broker", "ഏത് broker"), "kg_per_bag": ("the kg in one bag", "ഒരു bag എത്ര kg"), "lines": ("the items", "ഏതൊക്കെ ഐറ്റം"),
}


def _tell(card: dict[str, Any]) -> dict[str, Any]:
    """What the voice needs to go on, in words. The numbers are the server's."""
    lines = [
        {"line": i + 1, "item": ln["item"]["name"], "qty": amount(ln["qty"], ln["unit"] or "") if ln["qty"] else None, "rate": f"{_rs(ln['rate'])} {ln['rate_basis'] or ''}".strip() if ln.get("rate") else None}
        for i, ln in enumerate(card["lines"])
    ]
    out: dict[str, Any] = {"supplier": card["supplier"]["name"] or None, "lines": lines, "total": _rs(card["total"]) if card["total"] is not None else None}
    if card["issues"]:
        fields = list(dict.fromkeys(i["field"] for i in card["issues"]))
        out["missing"] = [i["message"] for i in card["issues"]][:6]
        out["ask"] = {"en": "Please tell me " + ", ".join(_ASK.get(f, (f, f))[0] for f in fields) + ".", "ml": ", ".join(_ASK.get(f, (f, f))[1] for f in fields) + " എന്ന് പറയാമോ?"}
        choose = {}
        for key, r in [("supplier", card["supplier"]), ("broker", card.get("broker") or {}), *((f"item {i + 1}", ln["item"]) for i, ln in enumerate(card["lines"]))]:
            if r.get("state") == "choose":
                choose[key] = [c["name"] for c in r["candidates"][:4]]
        if choose:
            out["choose_from"] = choose
    return out


def _read_back(card: dict[str, Any]) -> dict[str, str]:
    en, ml = [], []
    for ln in card["lines"]:
        q = amount(ln["qty"], ln["unit"])
        per = "per kg" if ln["rate_basis_key"] == "per_kg" or ln["unit"] == "kg" else f"per {ln['unit']}"
        en.append(f"{q} of {ln['item']['name']} at {_rs(ln['rate'])} {per}")
        ml.append(f"{ln['item']['name']} {q}, {per} {num(ln['rate'])} രൂപ")
    days = card["terms"].get("payment_days")
    return {
        "en": f"{card['supplier']['name']}: {'; '.join(en)}. Total {_rs(card['total'])}{f', payment in {days} days' if days else ''}. Shall I save it?",
        "ml": f"{card['supplier']['name']}: {'; '.join(ml)}. ആകെ {num(card['total'])} രൂപ{f', payment {days} ദിവസം' if days else ''}. Save ചെയ്യട്ടെ?",
    }


def _same(a: dict[str, Any], b: dict[str, Any]) -> bool:
    drop = ("held_at", "request_id", "allow_duplicate")
    return {k: v for k, v in a.items() if k not in drop} == {k: v for k, v in b.items() if k not in drop}


@router.post("/live/purchase")
async def live_purchase(business_id: uuid.UUID, body: FormIn, m: Member, user: Me, db: Db):
    """Put what was said on the form. When everything is there: the sentence to read out, and the code a yes will use."""
    from app.services.agent_purchase_card import build_card

    ctx = _ctx(business_id, m, db, user)
    if not _may("create_purchase", ctx):
        raise HTTPException(403, "forbidden")
    card, args = await build_card(ctx, {**L.merge_draft(body.draft, body.said), "pick_only_match": True})
    out: dict[str, Any] = {"card": card, "tell": _tell(card)}
    if not card["ready"] or args is None:
        return out
    odd = _odd_price(card)
    if odd:
        out["tell"]["needs_tap"] = f"The rate for {odd} is very different from last time. Ask the person to check it and press Save on the screen."
        return out
    out["tell"]["read_back"] = _read_back(card)
    out["code"] = await _hold(ctx, "voice:create_purchase", args)
    return out


@router.post("/live/count")
async def live_count(business_id: uuid.UUID, body: CountIn, m: Member, user: Me, db: Db):
    from app.services.agent_purchase_card import _item_rows, _resolve
    from app.services.unit_normalization import catalog_stock_unit

    ctx = _ctx(business_id, m, db, user)
    if not _may("record_physical_count", ctx):
        raise HTTPException(403, "forbidden")
    found = await _resolve(ctx, await _item_rows(ctx), None, body.item, True)
    if found["state"] != "ok":
        names = [c["name"] for c in found["candidates"][:4]]
        return {"count": None, "tell": {"choose_from": {"item": names}} if names else {"error": f"No item is called {body.item}."}}
    try:
        args = await A.prepare_count(ctx, {"item_id": found["id"], "counted_qty": body.qty})
    except ToolError as e:
        raise _http(e) from e
    item = (await db.execute(select(CatalogItem).where(CatalogItem.id == uuid.UUID(found["id"])))).scalar_one()
    unit, was = catalog_stock_unit(item), float(args["expected_qty"])
    shown = {"item_id": found["id"], "item": item.name, "qty": body.qty, "unit": unit, "was": was}
    code = await _hold(ctx, "voice:record_physical_count", args)
    far = was > 0 and body.qty > was * ODD_PRICE
    tell: dict[str, Any] = {"item": item.name, "counted": amount(body.qty, unit), "app_had": amount(was, unit)}
    if far:
        tell["needs_tap"] = "This is far more than the app has. Ask the person to check it and press Save on the screen."
    else:
        tell["read_back"] = {"en": f"{item.name}: {amount(body.qty, unit)} counted. The app had {amount(was, unit)}. Shall I save it?", "ml": f"{item.name}: എണ്ണിയത് {amount(body.qty, unit)}. App-ൽ {amount(was, unit)} ആയിരുന്നു. Save ചെയ്യട്ടെ?"}
    return {"count": shown, "tell": tell, "code": None if far else code, "tap_code": code}


@router.post("/live/yes")
async def live_yes(business_id: uuid.UUID, body: YesIn, m: Member, user: Me, db: Db):
    """The spoken yes. Saves exactly what was read out, once, or says why not."""
    from app.services.agent_purchase_card import build_card

    ctx = _ctx(business_id, m, db, user)
    if not L.is_yes(body.heard):
        raise HTTPException(422, {"code": "not_a_yes", "message": "That was not a clear yes. Ask again, or let them press Save."})
    pending = await ctx.store.pop(body.code)
    if pending is None or pending.expires_at < 0 or pending.tool not in VOICE_TOOLS or pending.user_id != ctx.user_id or pending.business_id != ctx.business_id:
        raise HTTPException(409, {"code": "read_again", "message": "Nothing is waiting for a yes. Read the details again first."})
    args = dict(pending.args)
    if time.time() - float(args.pop("held_at", 0)) < MIN_READ_S:
        raise HTTPException(409, {"code": "read_again", "message": "The yes came before the details were read. Read them again."})
    tool = VOICE_TOOLS[pending.tool]
    if not _may(tool, ctx):
        raise HTTPException(403, "forbidden")
    if tool == "create_purchase":
        now = (await build_card(ctx, body.draft))[1] if body.draft is not None else None
        if now is None or not _same(now, args):
            raise HTTPException(409, {"code": "read_again", "message": "The form changed after it was read. Read it again."})
    return await _save(ctx, tool, args)


@router.post("/live/tap")
async def live_tap(business_id: uuid.UUID, body: UndoIn, m: Member, user: Me, db: Db):
    """The Save button for a count (a purchase uses /purchase-card/save)."""
    ctx = _ctx(business_id, m, db, user)
    pending = await ctx.store.pop(body.code)
    if pending is None or pending.expires_at < 0 or pending.tool != "voice:record_physical_count" or pending.user_id != ctx.user_id or pending.business_id != ctx.business_id:
        raise HTTPException(409, {"code": "read_again", "message": "This is too old. Please say it again."})
    return await _save(ctx, "record_physical_count", {k: v for k, v in pending.args.items() if k != "held_at"})


async def _save(ctx: ToolContext, tool: str, args: dict[str, Any]) -> dict[str, Any]:
    try:
        out = await REGISTRY.execute_pending(_Pending(tool=tool, args=args, business_id=ctx.business_id, user_id=ctx.user_id, expires_at=float("inf")), ctx)
    except ToolError as e:
        code = 409 if e.code == "duplicate_purchase" else 422
        raise HTTPException(code, {"code": e.code, "message": str(e) if str(e) != e.code else "The save did not go through.", "needs_tap": True}) from e
    res: dict[str, Any] = {"saved": True, "tool": tool}
    if tool == "create_purchase":
        res |= {"purchase_id": out["id"], "bill": out["human_id"], "total": out.get("total_amount"), "undo_code": await _hold(ctx, UNDO_TOOL, {"purchase_id": out["id"]})}
        res["say"] = {"en": f"Saved, bill {out['human_id']}. Stock is added when the goods are received.", "ml": f"Save ചെയ്തു, bill {out['human_id']}. സാധനം കിട്ടുമ്പോൾ stock കൂടും."}
    else:
        res["say"] = {"en": f"Saved. {args['item_name']} is now {num(args['counted_qty'])}.", "ml": f"Save ചെയ്തു. {args['item_name']} ഇപ്പോൾ {num(args['counted_qty'])}."}
    return res


@router.post("/live/undo")
async def live_undo(business_id: uuid.UUID, body: UndoIn, m: Member, user: Me, db: Db):
    """Take back the bill this person saved by voice a few seconds ago. Works once, only while nothing has been received."""
    from app.routers.trade_purchases import _publish_purchase_changed
    from app.services import trade_purchase_service as tps

    ctx = _ctx(business_id, m, db, user)
    pending = await ctx.store.pop(body.code)
    if pending is None or pending.expires_at < 0 or pending.tool != UNDO_TOOL or pending.user_id != ctx.user_id or pending.business_id != ctx.business_id or time.time() - float(pending.args.get("held_at", 0)) > UNDO_S:
        raise HTTPException(409, {"code": "too_late", "message": "Too late to undo here. Open the bill to delete it."})
    pid = uuid.UUID(pending.args["purchase_id"])
    p = await tps.get_trade_purchase(db, business_id, pid)
    if p is None:
        raise HTTPException(404, "Purchase not found")
    if (p.delivery_status or "pending") != "pending":
        raise HTTPException(409, {"code": "too_late", "message": "The goods are already being received. Open the bill to change it."})
    await tps.delete_trade_purchase(db, business_id, pid)
    _publish_purchase_changed(business_id, p)
    if ctx.audit is not None:
        await ctx.audit("undo_purchase", {"purchase_id": str(pid), "bill": p.human_id})
    return {"undone": True}
