"""Live talk: one-time key, minutes, and the form the voice fills. A spoken yes saves only what was just read out."""
from __future__ import annotations

import secrets
import time
import uuid
from datetime import date, timezone
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.database import get_db
from app.deps import get_current_user, require_membership
from app.middleware.rate_limit import SlidingWindowLimiter
from app.models import AgentPendingAction, CatalogItem, Membership, User
from app.models.stock_physical_count import StockPhysicalCount
from app.routers.agent_tools import REGISTRY, ScreenIn, _ctx, _enforce_cap, _http, _open_page
from app.services import ai_risk
from app.services import agent_actions as A
from app.services import agent_records as RECORDS
from app.services import agent_reports_more as MORE
from app.services import live_voice as L
from app.services.agent_reports import amount, num, rate
from app.services import ai_limits, ai_meter, ai_setup, buying_memory, learned_words
from app.services.business_time import business_today, business_tz
from app.services.staff_view import should_redact_financials
from app.services.tool_registry import ToolContext, ToolError, _Pending

router = APIRouter(prefix="/v1/businesses/{business_id}/agent", tags=["agent"])

_START_LIMITER = SlidingWindowLimiter(max_requests=60, window_seconds=3600.0)
_PHOTO_LIMITER = SlidingWindowLimiter(max_requests=40, window_seconds=3600.0)
ODD_PRICE = 5.0  # this many times more or less than last time needs a tap
MIN_READ_S = 1.0  # a yes sooner than this after the form was ready cannot be an answer to the read-back
UNDO_S = 20  # the button shows for 10 seconds; the rest is for a slow connection
VOICE_TOOLS = {"voice:create_purchase": "create_purchase", "voice:record_physical_count": "record_physical_count", "voice:create_items": "create_item", "voice:change": "change"}
UNDO_TOOL = "voice:undo_purchase"

Member = Annotated[Membership, Depends(require_membership)]
Me = Annotated[User, Depends(get_current_user)]
Db = Annotated[AsyncSession, Depends(get_db)]


class StartIn(BaseModel):
    screen: ScreenIn | None = None
    session_id: uuid.UUID | None = None  # the line of this talk broke: go on with it
    resume: str | None = Field(default=None, max_length=4000)  # Google's handle of that talk
    lang: Literal["en", "ml"] | None = None  # the language the person chose


class UsedIn(BaseModel):
    text_in: int = Field(default=0, ge=0, le=100_000_000)
    audio_in: int = Field(default=0, ge=0, le=100_000_000)
    text_out: int = Field(default=0, ge=0, le=100_000_000)
    audio_out: int = Field(default=0, ge=0, le=100_000_000)


class BeatIn(BaseModel):
    session_id: uuid.UUID
    used: UsedIn | None = None


class FormIn(BaseModel):
    draft: dict[str, Any] = Field(default_factory=dict)  # what is on the screen
    said: dict[str, Any] = Field(default_factory=dict)  # what the person just said
    heard: str = Field(default="", max_length=4000)  # their own words


class ChangeIn(FormIn):
    action: str = Field(max_length=40)


class PhotoIn(BaseModel):
    images: list[str] = Field(default_factory=list, max_length=4)  # base64 JPEG, PNG, WebP or a short PDF
    text: str = Field(default="", max_length=20_000)  # a bill as text: from any AI tool, or a message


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
    cfg = await ai_setup.settings_for(db, business_id)
    return {"on": bool(cfg.live_voice_model), "seconds_left": await L.seconds_left(db, m.user_id, (await ai_limits.limits(db, business_id))["minutes_per_day"])}


@router.get("/tip")
async def tip(business_id: uuid.UUID, m: Member, user: Me, db: Db, page: str = Query(max_length=20), item_id: uuid.UUID | None = None, closed: str = Query("", max_length=6000), lang: Literal["en", "ml"] = "en") -> dict[str, Any] | None:
    """One useful line for the page being looked at, made from the real numbers. No AI, so it is instant and free. None = nothing worth saying.
    ``closed`` = tips already closed today; the next best one is given instead."""
    seen = set(closed.split(","))
    async for t in _tips(_ctx(business_id, m, db, user), m, page, item_id):
        if t["key"] not in seen:
            return _in(t, lang)
    return None


def _in(t: dict[str, Any], lang: str) -> dict[str, Any]:
    ml = t.pop("ml", None)
    return {**t, "text": ml} if lang == "ml" and ml else t


@router.post("/page")
async def open_page(business_id: uuid.UUID, body: ScreenIn, m: Member, user: Me, db: Db) -> dict[str, Any]:
    """The record that is open on a page, for the live talk: the short form the voice reads, and the full one its words are checked against."""
    from app.services.page_facts import for_ai

    page = await _open_page(_ctx(business_id, m, db, user), body) or {}
    return {"page": for_ai(page), "facts": page.get("record")}


class AdviceIn(BaseModel):
    draft: dict[str, Any] = Field(default_factory=dict)  # the purchase as it is on the page
    closed: list[Annotated[str, Field(max_length=200)]] = Field(default_factory=list, max_length=60)
    lang: Literal["en", "ml"] = "en"


@router.post("/advice")
async def advice(business_id: uuid.UUID, body: AdviceIn, m: Member, user: Me, db: Db) -> dict[str, Any] | None:
    """One line about the purchase being filled in, the most serious first. No AI. None = nothing worth saying."""
    ctx = _ctx(business_id, m, db, user)
    async for t in _purchase_advice(ctx, body.draft):
        if t["key"] not in body.closed:
            return _in(t, body.lang)
    return None


FAR_ABOVE = 3.0  # this many times the usual quantity is worth a look


async def _purchase_advice(ctx: ToolContext, draft: dict[str, Any]):
    from app.models import TradePurchase, TradePurchaseLine

    bid, staff = uuid.UUID(str(ctx.business_id)), should_redact_financials(ctx.role)
    lines = [x for x in (draft.get("lines") or [])[:30] if isinstance(x, dict)]
    ids = [i for x in lines if (i := MORE._uuid(x.get("catalog_item_id")))]
    names = dict((await ctx.db.execute(select(CatalogItem.id, CatalogItem.name).where(CatalogItem.business_id == bid, CatalogItem.id.in_(ids)))).all()) if ids else {}
    if not names:
        return
    for x in lines:
        iid, unit = MORE._uuid(x.get("catalog_item_id")), str(x.get("unit") or "").lower()
        try:
            qty = float(x.get("qty") or 0)
        except (TypeError, ValueError):
            continue
        if iid not in names or qty <= 0:
            continue
        usual = (await buying_memory.item_memory(ctx.db, bid, iid, money=False))["usual"].get("qty")
        if usual and usual["unit"] == unit and usual["qty"] > 0 and qty >= usual["qty"] * FAR_ABOVE:
            was, now = amount(usual["qty"], unit), num(qty)
            yield {"key": f"qty:{iid}:{now}", "text": f"{names[iid]}: usual is {was}. You typed {now}.", "ml": f"{names[iid]}: സാധാരണ {was}. നിങ്ങൾ എഴുതിയത് {now}."}
    if sup := MORE._uuid(draft.get("supplier_id")):
        T, N = TradePurchase, TradePurchaseLine
        row = (await ctx.db.execute(
            select(T.id, T.human_id, N.item_name).join(N, N.trade_purchase_id == T.id)
            .where(T.business_id == bid, T.supplier_id == sup, T.purchase_date == business_today(), T.status.notin_(MORE._DEAD), N.catalog_item_id.in_(list(names))).order_by(T.created_at.desc()).limit(1)
        )).first()
        if row:
            yield {"key": f"same:{row.id}", "text": f"Bill {row.human_id} of today already has {row.item_name} from this supplier.", "ml": f"ഈ സപ്ലയറുടെ ഇന്നത്തെ ബില്ലിൽ ({row.human_id}) {row.item_name} ഉണ്ട്.", "label": "Open bill", "to": f"/purchase/detail/{row.id}"}
    from app.services.agent_purchase_card import build_card

    try:
        card = (await build_card(ctx, draft))[0]
    except (ToolError, HTTPException, ValueError, KeyError, TypeError):
        return  # a half filled form is no reason for an error
    for kinds in (("way",) if staff else ("price", "way")):
        if t := await _buying_tip(ctx, card, kinds):
            yield {"key": "buy:" + t["en"][:180], "text": t["en"], "ml": t["ml"]}


async def _due(ctx: ToolContext, item_id: uuid.UUID | None = None) -> dict[str, Any] | None:
    """"Usually bought every 9 days": learned from the bills."""
    bid = uuid.UUID(str(ctx.business_id))
    found = [d for d in await buying_memory.due(ctx.db, bid, business_today(), limit=500 if item_id else 3) if item_id in (None, d["item"])]
    if not found:
        return None
    d = found[0]
    name = (await ctx.db.execute(select(CatalogItem.name).where(CatalogItem.id == d["item"], CatalogItem.business_id == bid, CatalogItem.deleted_at.is_(None)))).scalar_one_or_none()
    if name is None:
        return None
    go = {"label": "Order it", "to": f"/purchase/new?items={d['item']}"} if not should_redact_financials(ctx.role) and _may("create_purchase", ctx) else {"label": "Open item", "to": f"/catalog/item/{d['item']}"}
    return {"key": f"due:{d['item']}:{d['due_on']}", "text": f"{name} is bought about every {d['every_days']} days. It is day {d['since']}.", "ml": f"{name} ഏകദേശം {d['every_days']} ദിവസം കൂടുമ്പോൾ വാങ്ങും. ഇന്ന് {d['since']}-ാം ദിവസം.", **go}


def _low_tip(ctx: ToolContext, page: str, snap: dict[str, Any]) -> dict[str, Any]:
    staff, n, it = should_redact_financials(ctx.role), snap["count"], snap["items"][0]
    key = f"low:{n}:{it['id']}"
    need = max(0.0, it["reorder_level"] - it["current_stock"])
    order = {"label": "Order now", "to": "/purchase/new?items=" + ",".join(i["id"] for i in snap["items"])} if not staff and _may("create_purchase", ctx) else {"label": "Show them", "to": "/staff/low-stock" if staff else "/stock/low-stock"}
    if page == "home":
        return {"key": key, "text": f"{n} {'item is' if n == 1 else 'items are'} low. First: {it['name']}.", "ml": f"{n} ഐറ്റം കുറവാണ്. ആദ്യം: {it['name']}.", **order}
    left = "none left" if it["out"] else f"{amount(it['current_stock'], it['unit'])} left"
    left_ml = "തീർന്നു" if it["out"] else f"{amount(it['current_stock'], it['unit'])} ബാക്കി"
    return {"key": "stock:" + key, "text": f"{it['name']}: {left}" + (f", order {amount(need, it['unit'])}." if need else "."), "ml": f"{it['name']}: {left_ml}" + (f", {amount(need, it['unit'])} വാങ്ങണം." if need else "."), "label": "Open item", "to": f"/catalog/item/{it['id']}"}


async def _tips(ctx: ToolContext, m: Membership, page: str, item_id: uuid.UUID | None):
    """Every tip for the page, the most useful first."""
    from app.services import agent_reports as R

    db, business_id = ctx.db, uuid.UUID(str(ctx.business_id))
    staff = should_redact_financials(m.role)
    if page in ("home", "stock"):
        snap = await A.low_stock_snapshot(db, business_id, limit=20)
        if snap["count"]:
            yield _low_tip(ctx, page, snap)
        if d := await _due(ctx):
            yield d
        if page == "home" and (m.role or "") in ("owner", "admin") and (twins := await buying_memory.twins(db, business_id)):
            a, b = twins[0]["people"][:2]
            yield {"key": f"twins:{a['id']}:{b['id']}", "text": f"{a['name']} and {b['name']} look like the same {twins[0]['kind']}. Two names split the price history.", "ml": f"{a['name']}, {b['name']}: ഒരാൾ തന്നെയാണെന്ന് തോന്നുന്നു.", "label": "Open Contacts", "to": "/contacts"}
    if page == "item" and item_id:
        item = (await db.execute(select(CatalogItem).where(CatalogItem.id == item_id, CatalogItem.business_id == business_id, CatalogItem.deleted_at.is_(None)))).scalar_one_or_none()
        if item is None:
            return
        at = (await db.execute(select(func.max(StockPhysicalCount.counted_at)).where(StockPhysicalCount.item_id == item_id))).scalar_one_or_none()
        if at is None:
            yield {"key": f"item:{item_id}:never", "text": "This item was never counted on the shelf. Say the number to me, or tap Physical.", "ml": "ഈ ഐറ്റം ഇതുവരെ എണ്ണിയിട്ടില്ല. എണ്ണം എന്നോട് പറയൂ, അല്ലെങ്കിൽ Physical തൊടൂ."}
        days = 0 if at is None else (business_today() - (at if at.tzinfo else at.replace(tzinfo=timezone.utc)).astimezone(business_tz()).date()).days
        if days >= 3:
            yield {"key": f"item:{item_id}:{days}", "text": f"Not counted for {days} days. Say the number to me, or tap Physical.", "ml": f"{days} ദിവസമായി എണ്ണിയിട്ടില്ല. എണ്ണം എന്നോട് പറയൂ, അല്ലെങ്കിൽ Physical തൊടൂ."}
        if d := await _due(ctx, item_id):
            yield d
        known = (await buying_memory.sellers(db, business_id, [item_id], money=False)).get(str(item_id))
        if known and known["sellers"] and (who := known["sellers"][0])["phone"]:
            yield {"key": f"seller:{item_id}:{who['id']}", "text": f"Usual supplier: {who['name']}.", "ml": f"സ്ഥിരം സപ്ലയർ: {who['name']}.", "label": "Call", "to": "tel:" + "".join(c for c in who["phone"] if c in "+0123456789")}
    if page == "purchases":
        n, bills = await R.waiting_bills(ctx, 1)
        p, sup = bills[0] if n else (None, "")
        days = (business_today() - p.purchase_date).days if p else 0
        if days >= 2:
            yield {"key": f"wait:{p.id}:{days}", "text": f"{sup}: ordered {days} days ago, not received.", "ml": f"{sup}: ഓർഡർ ചെയ്തിട്ട് {days} ദിവസമായി, കിട്ടിയിട്ടില്ല.", "label": "Open bill", "to": f"/purchase/detail/{p.id}"}
        if d := await _due(ctx):
            yield d
    if page == "reports" and not staff and (m.role == "owner" or ctx.permissions.get("reports_access")):
        out = await R.run_report(ctx, {"topic": "purchases", "period": "month"})
        ch = out["metrics"][0].get("change")
        if ch is None or abs(ch) < 5:
            return
        yield {"key": f"spend:{business_today():%Y-%m}:{round(ch)}", "text": f"Spend is {'up' if ch > 0 else 'down'} {num(abs(round(ch)))}% on the same days last month.", "ml": f"വാങ്ങിയ തുക കഴിഞ്ഞ മാസം ഇതേ ദിവസങ്ങളേക്കാൾ {num(abs(round(ch)))}% {'കൂടുതൽ' if ch > 0 else 'കുറവ്'}."}
    if page == "bill" and item_id:
        async for t in _bill_tips(ctx, item_id, staff):
            yield t
    if page == "supplier" and item_id and not staff:
        async for t in _supplier_tips(ctx, item_id):
            yield t
    if page == "low":
        for it in (await A.low_stock_snapshot(db, business_id, limit=5))["items"]:
            last = (await buying_memory.item_memory(db, business_id, uuid.UUID(it["id"]), money=False))["last"]
            if not last or not last.get("supplier"):
                continue
            who, much = last["supplier"]["name"], amount(last["qty"], last["unit"])
            go = {"label": "Order it", "to": f"/purchase/new?items={it['id']}"} if not staff and _may("create_purchase", ctx) else {"label": "Open item", "to": f"/catalog/item/{it['id']}"}
            yield {"key": f"again:{it['id']}:{last['booked']}", "text": f"{it['name']}: last bought {much} from {who}.", "ml": f"{it['name']}: അവസാനം {who}-ൽ നിന്ന് {much} വാങ്ങി.", **go}


async def _bill_tips(ctx: ToolContext, bill_id: uuid.UUID, staff: bool):
    from app.models import TradePurchase

    today = business_today()
    p = next(iter(await MORE._bills_of(ctx, TradePurchase.id == bill_id)), None)
    if p is None:
        return
    days = (today - p.purchase_date).days
    if days >= 2 and MORE.stage(p) != "Received":
        yield {"key": f"wait:{p.id}:{days}", "text": f"Ordered {days} days ago, not received yet.", "ml": f"ഓർഡർ ചെയ്തിട്ട് {days} ദിവസമായി, കിട്ടിയിട്ടില്ല.", "label": "Receive goods", "to": f"/{'staff' if staff else 'purchase'}/receive/{p.id}"}
    owed, due = MORE.balance(p), MORE.due_on(p)
    if staff or not owed or not due or (due - today).days > 7:
        return
    late = (today - due).days
    when, ml = (f"{late} {'day' if late == 1 else 'days'} late", f"{late} ദിവസം വൈകി") if late > 0 else ("due today", "ഇന്ന് കൊടുക്കണം") if late == 0 else (f"due on {due:%d %b}", f"{due:%d %b}-ന് കൊടുക്കണം")
    yield {"key": f"owed:{p.id}:{late}", "text": f"Balance {MORE.inr(owed)}, {when}.", "ml": f"ബാക്കി {num(round(owed))} രൂപ, {ml}."}


async def _supplier_tips(ctx: ToolContext, supplier_id: uuid.UUID):
    from app.models import TradePurchase

    today, bid = business_today(), uuid.UUID(str(ctx.business_id))
    late = sorted((b for b in await MORE._bills_of(ctx, TradePurchase.supplier_id == supplier_id) if MORE.balance(b) and (d := MORE.due_on(b)) and d < today), key=MORE.due_on)
    if late:
        total, n = round(sum(map(MORE.balance, late)), 2), len(late)
        yield {"key": f"late:{supplier_id}:{n}:{total}", "text": f"{MORE.inr(total)} is late on {n} {'bill' if n == 1 else 'bills'}.", "ml": f"{n} ബില്ലിൽ {num(round(total))} രൂപ വൈകി.", "label": "Open bill", "to": f"/purchase/detail/{late[0].id}"}
    usual = (await buying_memory.usual_items(ctx.db, bid, suppliers=[supplier_id], money=False, limit=5)).get(str(supplier_id), [])
    low = {i["id"]: i for i in (await A.low_stock_snapshot(ctx.db, bid, limit=50))["items"]}
    for u in usual:
        if it := low.get(u["id"]):
            left = "none left" if it["out"] else f"{amount(it['current_stock'], it['unit'])} left"
            left_ml = "തീർന്നു" if it["out"] else f"{amount(it['current_stock'], it['unit'])} ബാക്കി"
            yield {"key": f"sup-low:{supplier_id}:{u['id']}", "text": f"{u['name']} is low, {left}. You usually buy it here.", "ml": f"{u['name']} കുറവാണ്, {left_ml}. സാധാരണ ഇവിടെ നിന്നാണ് വാങ്ങുന്നത്.", **({"label": "Order it", "to": f"/purchase/new?items={u['id']}"} if _may("create_purchase", ctx) else {})}


@router.post("/live-token")
async def live_token(business_id: uuid.UUID, body: StartIn, m: Member, user: Me, db: Db):
    """A key for one talk. ``{"on": false}`` = use record-and-send instead (no key, or Google is not reachable)."""
    from app.services.llm_failover import resolve_provider_keys

    _enforce_cap(_START_LIMITER, user)
    cfg = await ai_setup.settings_for(db, business_id)
    key = (await resolve_provider_keys(cfg, db, business_id)).get("gemini") if cfg.live_voice_model else None
    if not key:
        return {"on": False}
    if not await ai_limits.month_left(db, business_id):
        raise HTTPException(429, {"code": "live_limit", "message": "Live talk is paused: the shop reached its monthly AI limit. You can still type. The owner can change the limit in Settings."})
    left = await L.seconds_left(db, m.user_id, (await ai_limits.limits(db, business_id))["minutes_per_day"])
    if left < L.MIN_START_S:
        raise HTTPException(429, {"code": "live_limit", "message": "Your live voice time for today is used. You can still type, and it starts again tomorrow."})
    going_on = body.session_id is not None and await L.owns(db, m.user_id, body.session_id)
    ctx = _ctx(business_id, m, db, user)
    money = not should_redact_financials(m.role) and bool(m.role == "owner" or ctx.permissions.get("reports_access"))
    buy, count = _may("create_purchase", ctx), _may("record_physical_count", ctx)
    names = await L._names(db, business_id, with_suppliers=buy)
    from app.services import agent_reports as R
    from app.services.page_facts import for_ai

    page = await _open_page(ctx, body.screen) or {}
    seen = body.screen.for_ai() if body.screen else None
    if seen and page.get("what"):
        seen["open"] = for_ai(page)
    how_many = await R.run_report(ctx, {"topic": "lists"})
    system = L.instructions(
        name=(user.name or "").split(" ")[0], role=m.role, items=names.items, suppliers=names.suppliers, brokers=names.brokers, money=money, screen=seen, malayalam=body.lang == "ml", how_many=how_many["say"]["en"],
    )
    token = await L.one_time_key(key, L.setup(cfg.live_voice_model, cfg.live_voice_name, system, L.tools_for(buy, count, money, _may("create_item", ctx), [a for a in RECORDS.ACTIONS if _may(a, ctx)]), body.resume if going_on else None), left)
    if token is None:
        return {"on": False}
    sid = body.session_id if going_on else await L.open_session(db, business_id, m.user_id, cfg.live_voice_model)
    return {"on": True, "token": token, "url": L.SOCKET_URL, "model": f"models/{cfg.live_voice_model}", "session_id": str(sid), "seconds_left": left, "facts": [how_many, page.get("record")]}


@router.post("/live-beat")
async def live_beat(business_id: uuid.UUID, body: BeatIn, m: Member, db: Db):
    if not await L.beat(db, m.user_id, body.session_id, body.used.model_dump() if body.used else None):
        raise HTTPException(404, "session_not_found")
    left = await L.seconds_left(db, m.user_id, (await ai_limits.limits(db, business_id))["minutes_per_day"])
    return {"seconds_left": left if await ai_limits.month_left(db, business_id) else 0}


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
    """What looks wrong about a price, or None."""
    for ln in card["lines"]:
        last, rate, hint = ln.get("last_rate") or {}, ln.get("rate"), ln.get("hint") or {}
        if not rate:
            continue
        kg = float(ln.get("kg_per_bag") or 0)
        now_kg = rate if ln["unit"] == "kg" or ln.get("rate_basis_key") == "per_kg" else (rate / kg if ln["unit"] == "bag" and kg else None)
        was = last.get("per_kg") if now_kg and last.get("per_kg") else (last.get("rate") if last.get("unit") == ln["unit"] and ln.get("rate_basis_key") != "per_kg" else None)
        now, what = now_kg if now_kg and last.get("per_kg") else rate, "last time"
        if not was and hint.get("rate"):  # no bill of this supplier: another supplier's last price, or the price saved on the item
            was, now, what = hint["rate"], rate, "last time" if hint.get("rate_from") == "bill" else "the saved price"
            if hint["basis"] != ln.get("rate_basis_key") and ln["unit"] == "bag":
                was = was * kg if hint["basis"] == "per_kg" else (was / kg if kg else None)
        if was and (now > was * ODD_PRICE or now < was / ODD_PRICE):
            return f"The purchase rate for {ln['item']['name']} is very different from {what}."
        if ln.get("selling_note"):
            return f"The selling rate for {ln['item']['name']} is {ln['selling_note'][0].lower()}{ln['selling_note'][1:]}."
    return None


def _rs(v: Any) -> str:
    return f"₹{rate(v)}"  # with paise when there are any: a rate is never rounded


_ASK = {
    "supplier": ("the supplier", "supplier ആരാണ്"), "item": ("the item", "ഏത് ഐറ്റം"), "qty": ("how many", "എത്ര എണ്ണം"), "unit": ("bag, box or kg", "bag ആണോ kg ആണോ"),
    "rate": ("the purchase rate", "purchase rate എത്ര"), "rate_basis": ("whether the purchase rate is per bag or per kg", "purchase rate ഒരു bag-നാണോ kg-നാണോ"),
    "selling_rate": ("the selling rate", "selling rate എത്ര"), "selling_basis": ("whether the selling rate is per bag or per kg", "selling rate ഒരു bag-നാണോ kg-നാണോ"), "date": ("the date", "തീയതി"),
    "broker": ("which broker", "ഏത് broker"), "commission": ("whether the commission is percent, or rupees for a bag, a kg or the whole bill", "commission ശതമാനമാണോ, bag-നാണോ, kg-നാണോ, bill-നാണോ"),
    "discount": ("the discount in percent", "discount എത്ര ശതമാനം"), "payment_days": ("the payment days", "payment എത്ര ദിവസം"), "kg_per_bag": ("the kg in one bag", "ഒരു bag എത്ര kg"), "lines": ("the items", "ഏതൊക്കെ ഐറ്റം"),
}


def _per(ln: dict[str, Any], basis: str | None) -> str:
    return "per kg" if basis == "per_kg" or ln["unit"] == "kg" else f"per {ln['unit'] or 'unit'}"


def _no_sell(card: dict[str, Any]) -> list[dict[str, Any]]:
    """Lines whose selling rate still has to be asked. It is not needed to save: a tap on Save, or "no selling rate", goes on without it."""
    return [ln for ln in card["lines"] if ln["selling_rate"] is None and not ln["no_selling_rate"]]


def _last_time(ln: dict[str, Any]) -> dict[str, str] | None:
    """The known prices, only while one of them is still being asked. A price from a bill and a price saved on the item are named apart."""
    h = ln.get("hint") or {}
    open_ = [k for k, o in (("rate", ln["rate"] is None), ("sell", ln in _no_sell({"lines": [ln]}))) if o and h.get(k)]
    per = _per(ln, h["basis"]) if ln["unit"] and open_ else ""
    word = {"rate": "purchase rate", "sell": "selling rate"}
    en, ml = [], []
    for source, e, m in (("bill", "Last time", "കഴിഞ്ഞ തവണ"), ("saved", "Saved on the item, not from a bill", "ഐറ്റത്തിൽ എഴുതിവെച്ചത്")):
        if want := [k for k in open_ if h.get(f"{k}_from") == source]:
            en.append(f"{e}: " + ", ".join(f"{word[k]} {_rs(h[k])} {per}".strip() for k in want) + ".")
            ml.append(f"{m} " + ", ".join(f"{word[k]} {per} {num(h[k])} രൂപ" for k in want) + ".")
    if ln["rate"] is None and h.get("saved_doubt"):
        en.append("The saved price of this item is not clear, so do not say any price.")
        ml.append("ഈ ഐറ്റത്തിന്റെ സേവ് ചെയ്ത വില വ്യക്തമല്ല.")
    return {"en": " ".join(en), "ml": " ".join(ml)} if en else None


_COMM = {"percent": ("percent", "ശതമാനം"), "flat_bag": ("a bag", "ഒരു bag-ന്"), "flat_kg": ("a kg", "ഒരു kg-ക്ക്"), "flat_box": ("a box", "ഒരു box-ന്"), "flat_tin": ("a tin", "ഒരു tin-ന്"), "flat_invoice": ("for the bill", "bill-ന്")}


def _terms_said(t: dict[str, Any], discount_money: float | None = None) -> tuple[list[str], list[str]]:
    """Everything beside the goods that is on the bill, in words. What changes the money is never left out."""
    en, ml = [], []
    if t.get("broker_name"):
        en.append(f"broker {t['broker_name']}")
        ml.append(f"broker {t['broker_name']}")
    if t.get("commission_percent"):
        en.append(f"commission {num(t['commission_percent'])} percent")
        ml.append(f"commission {num(t['commission_percent'])} ശതമാനം")
    elif t.get("commission_money"):
        e, m = _COMM[t.get("commission_mode") or "flat_invoice"]
        en.append(f"commission {_rs(t['commission_money'])} {e}")
        ml.append(f"commission {m} {rate(t['commission_money'])} രൂപ")
    if t.get("payment_days") is not None:
        d = int(t["payment_days"])
        en.append(f"payment in {d} days" if d else "payment now")
        ml.append(f"payment {d} ദിവസം" if d else "payment ഇപ്പോൾ")
    if t.get("discount"):
        en.append(f"discount {num(t['discount'])} percent" + (f", {_rs(discount_money)}" if discount_money else ""))
        ml.append(f"discount {num(t['discount'])} ശതമാനം" + (f", {rate(discount_money)} രൂപ" if discount_money else ""))
    if t.get("freight_amount"):
        inside = t.get("freight_type") == "included"
        en.append(f"freight {_rs(t['freight_amount'])}" + (", already in the rate" if inside else ""))
        ml.append(f"freight {rate(t['freight_amount'])} രൂപ" + (", rate-ൽ ഉൾപ്പെട്ടത്" if inside else ""))
    return en, ml


def _ask_once(card: dict[str, Any]) -> dict[str, str] | None:
    """Broker, payment days, discount and commission are asked one time, together. Not when the person already gave them."""
    t, offer = card["terms"], card.get("offer") or {}
    if card["extras_asked"] or card.get("photo"):
        return None
    if any(t.get(k) not in (None, "") for k in ("broker_id", "payment_days", "discount", "commission_percent", "commission_money")):
        if not (t.get("broker_id") and (offer.get("commission_percent") or offer.get("commission_money"))):
            return None
        en, ml = _terms_said({k: v for k, v in offer.items() if k.startswith("commission")})
        return {"en": f"{t['broker_name']}'s usual {en[0]}. Shall I add it?", "ml": f"{t['broker_name']}-ന്റെ {ml[0]} ചേർക്കട്ടെ?"}
    en, ml = _terms_said(offer)
    return {
        "en": "Any broker, payment days, discount or commission?" + (f" Last time: {', '.join(en)}." if en else ""),
        "ml": "Broker, payment ദിവസം, discount, commission വല്ലതും ഉണ്ടോ?" + (f" കഴിഞ്ഞ തവണ {', '.join(ml)}." if ml else ""),
    }


def _make_new(card: dict[str, Any], ctx: ToolContext) -> dict[str, str] | None:
    """A name that is not in the shop's lists and sounds like none of them: a new one can be made, and the purchase waits."""
    for what, tool, r in [("supplier", "create_supplier", card["supplier"]), ("broker", "create_broker", card.get("broker") or {}), *(("item", "create_item", ln["item"]) for ln in card["lines"])]:
        if r.get("name") and r.get("state") == "missing" and _may(tool, ctx):
            word = {"supplier": "supplier", "broker": "broker", "item": "ഐറ്റം"}[what]
            return {"what": what, "name": r["name"], "en": f"There is no {what} called {r['name']}. Shall I make a new one?", "ml": f"{r['name']} എന്ന {word} ഇല്ല. പുതിയത് ഉണ്ടാക്കട്ടെ?"}
    return None


def _tell(card: dict[str, Any]) -> dict[str, Any]:
    """What the voice needs to go on, in words. The numbers are the server's."""
    lines = [
        {"line": i + 1, "item": ln["item"]["name"], "qty": amount(ln["qty"], ln["unit"] or "") if ln["qty"] else None, "rate": f"{_rs(ln['rate'])} {ln['rate_basis'] or ''}".strip() if ln.get("rate") else None,
         "selling_rate": f"{_rs(ln['selling_rate'])} {_per(ln, ln['selling_basis_key'])}" if ln.get("selling_rate") else "none wanted" if ln["no_selling_rate"] else None, "last_time": _last_time(ln)}
        for i, ln in enumerate(card["lines"])
    ]
    out: dict[str, Any] = {"supplier": card["supplier"]["name"] or None, "lines": lines, "total": _rs(card["total"]) if card["total"] is not None else None}
    if said := _terms_said(card["terms"], card.get("discount_money"))[0]:
        out["also"] = said
    sell = _no_sell(card)
    if card["issues"] or sell:
        fields = list(dict.fromkeys([i["field"] for i in card["issues"]] + (["selling_rate"] if sell else [])))
        if help_ := next((ln["unit_help"] for ln in card["lines"] if ln.get("unit_help")), None):
            out["kept_in_kg"] = {"en": f"The app keeps this item in kg. Shall I write {num(help_['kg'])} kg?" + (f" Or tap Make it a {num(help_['kg_per_bag'])} kg bag on the screen." if help_["can_fix"] else ""),
                                 "ml": f"ഈ ഐറ്റം app-ൽ kg-ലാണ്. {num(help_['kg'])} kg എന്ന് എഴുതട്ടെ?"}
        out["missing"] = ([i["message"] for i in card["issues"]] + [f"What is the selling rate of {ln['item']['name']}?" for ln in sell if ln["item"]["name"]])[:8]
        out["ask"] = {"en": "Please tell me " + ", ".join(_ASK.get(f, (f, f))[0] for f in fields) + ".", "ml": ", ".join(_ASK.get(f, (f, f))[1] for f in fields) + " എന്ന് പറയാമോ?"}
        if any(not ln["item"]["name"] for ln in card["lines"]):
            out["left_out"] = "A line has no item name. If they said it, do not ask: call purchase_form again now with that line's number and the item. Ask only when they did not say it."
        choose = {}
        for key, r in [("supplier", card["supplier"]), ("broker", card.get("broker") or {}), *((f"item {i + 1}", ln["item"]) for i, ln in enumerate(card["lines"]))]:
            if r.get("state") == "choose":
                choose[key] = [c["name"] for c in r["candidates"][:4]]
                if r.get("how_many"):
                    out["how_many"] = f"{r['how_many']} names match {r['name']}. Ask which brand or size, and name two."
        if choose:
            out["choose_from"] = choose
    return out


def _read_back(card: dict[str, Any]) -> dict[str, str]:
    en, ml = [], []
    for ln in card["lines"]:
        q = amount(ln["qty"], ln["unit"])
        per, sell = _per(ln, ln["rate_basis_key"]), ln["selling_rate"]
        sper = _per(ln, ln["selling_basis_key"])
        en.append(f"{q} of {ln['item']['name']}, purchase rate {_rs(ln['rate'])} {per}, " + (f"selling rate {_rs(sell)} {sper}" if sell else "no selling rate"))
        ml.append(f"{ln['item']['name']} {q}, purchase rate {per} {num(ln['rate'])} രൂപ, " + (f"selling rate {sper} {num(sell)} രൂപ" if sell else "selling rate ഇല്ല"))
    xen, xml = _terms_said(card["terms"], card.get("discount_money"))
    if card.get("invoice_number"):
        xen.append(f"invoice {card['invoice_number']}")
        xml.append(f"invoice {card['invoice_number']}")
    if card["purchase_date"] != business_today().isoformat():
        day = date.fromisoformat(card["purchase_date"])
        xen.append(f"dated {day.day} {day:%B}")
        xml.append(f"തീയതി {day.day} {day:%B}")
    more_en, more_ml = (f" {', '.join(x)}." if x else "" for x in (xen, xml))
    return {
        "en": f"{card['supplier']['name']}: {'; '.join(en)}.{more_en[:2].upper()}{more_en[2:]} Total {_rs(card['total'])}. Shall I save it?",
        "ml": f"{card['supplier']['name']}: {'; '.join(ml)}.{more_ml} ആകെ {num(card['total'])} രൂപ. Save ചെയ്യട്ടെ?",
    }


def _same(a: dict[str, Any], b: dict[str, Any]) -> bool:
    drop = ("held_at", "request_id", "allow_duplicate", "learn")
    return {k: v for k, v in a.items() if k not in drop} == {k: v for k, v in b.items() if k not in drop}


async def _buying_tip(ctx: ToolContext, card: dict[str, Any], kinds: tuple[str, ...] = ("price", "way")) -> dict[str, str] | None:
    """One fact worth knowing before this purchase is saved, from real bills only: a price that moved, or the same goods still on the way."""
    from app.models import TradePurchase, TradePurchaseLine
    from app.services.trade_purchase_service import pending_delivery_filters

    moved = []
    for ln in card["lines"]:
        h, rate = ln.get("hint") or {}, ln.get("rate")
        if h.get("rate_from") == "bill" and h.get("rate") and rate and h.get("basis") == ln.get("rate_basis_key") and abs(rate / h["rate"] - 1) >= 0.03:
            moved.append((abs(rate / h["rate"] - 1), ln["item"]["name"], rate - h["rate"], h["rate"]))
    if moved and "price" in kinds:
        _, name, diff, last = max(moved)
        en = f"{name} is {_rs(abs(diff))} {'more' if diff > 0 else 'less'} than last time, which was {_rs(last)}."
        return {"en": en, "ml": f"{name}: കഴിഞ്ഞ തവണ {num(last)} രൂപ ആയിരുന്നു, ഇപ്പോൾ {num(abs(round(diff, 2)))} രൂപ {'കൂടുതൽ' if diff > 0 else 'കുറവ്'}."}
    if "way" not in kinds:
        return None
    ids = [uuid.UUID(ln["item"]["id"]) for ln in card["lines"] if ln["item"].get("id")]
    row = (await ctx.db.execute(
        select(TradePurchaseLine.item_name, TradePurchaseLine.qty, TradePurchaseLine.unit, TradePurchase.purchase_date).join(TradePurchase, TradePurchase.id == TradePurchaseLine.trade_purchase_id)
        .where(TradePurchase.business_id == uuid.UUID(str(ctx.business_id)), TradePurchaseLine.catalog_item_id.in_(ids), *pending_delivery_filters()).order_by(TradePurchase.purchase_date.desc()).limit(1)
    )).first()
    if not row:
        return None
    much = amount(float(row.qty), (row.unit or "").lower())
    return {"en": f"{much} of {row.item_name} ordered on {row.purchase_date:%d %b} are still on the way.", "ml": f"{row.item_name} {much} ഓർഡർ ചെയ്തത് ഇനിയും എത്തിയിട്ടില്ല."}


@router.post("/live/purchase")
async def live_purchase(business_id: uuid.UUID, body: FormIn, m: Member, user: Me, db: Db):
    """Put what was said on the form. When everything is there: the sentence to read out, and the code a yes will use."""
    from app.services.agent_purchase_card import build_card

    ctx = _ctx(business_id, m, db, user)
    if not _may("create_purchase", ctx):
        raise HTTPException(403, "forbidden")
    card, args = await build_card(ctx, {**L.merge_draft(body.draft, L.only_what_was_said(body.said, body.heard)), "pick_only_match": True, "ask_rates": True})
    out: dict[str, Any] = {"card": card, "tell": _tell(card)}
    if new := _make_new(card, ctx):
        out["tell"]["make_new"] = new
    if not card["ready"] or args is None:
        return out
    if same := card.get("similar"):
        out["tell"]["needs_tap"] = f"Bill {same['bill']} was just saved with the same supplier, items and amount. Say this first and ask if it is really another bill. If it is, they press Save on the screen."
        return out
    odd = _odd_price(card)
    if odd:
        out["tell"]["needs_tap"] = f"{odd} Ask the person to check it and press Save on the screen."
        return out
    if _no_sell(card):
        return out
    if (tip := await _buying_tip(ctx, card)) and tip["en"] != body.draft.get("tip"):
        out["tell"]["tip"] = tip
    card["tip"] = tip["en"] if tip else None
    if once := _ask_once(card):
        card["extras_asked"] = True
        out["tell"]["ask_once"] = once
        return out
    card["extras_asked"] = True  # taking a broker off again does not bring the question back
    out["tell"]["read_back"] = _read_back(card)
    paper = (card.get("photo") or {}).get("total")
    if paper and abs(paper - card["total"]) > 1:
        out["tell"]["read_back"] = {"en": f"The paper says total {_rs(paper)}, but this adds up to {_rs(card['total'])}. " + out["tell"]["read_back"]["en"], "ml": f"പേപ്പറിൽ ആകെ {num(paper)} രൂപ, ഇവിടെ {num(card['total'])} രൂപ. " + out["tell"]["read_back"]["ml"]}
    out["code"] = await _hold(ctx, "voice:create_purchase", args)
    return out


@router.post("/live/count")
async def live_count(business_id: uuid.UUID, body: CountIn, m: Member, user: Me, db: Db):
    from app.services.agent_purchase_card import _item_rows, _resolve
    from app.services.unit_normalization import catalog_stock_unit

    ctx = _ctx(business_id, m, db, user)
    if not _may("record_physical_count", ctx):
        raise HTTPException(403, "forbidden")
    found = await _resolve(ctx, await _item_rows(ctx), None, body.item, True, "item")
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


@router.post("/live/items")
async def live_items(business_id: uuid.UUID, body: FormIn, m: Member, user: Me, db: Db):
    """New items as they are said: one, or a group. When nothing is open: the sentence to read out, and the code a yes will use."""
    from app.services import agent_item_card as I

    ctx = _ctx(business_id, m, db, user)
    if not _may("create_item", ctx):
        raise HTTPException(403, "forbidden")
    card, rows = await I.build(ctx, I.merge(body.draft, body.said))
    out: dict[str, Any] = {"card": card, "tell": I.tell(card)}
    if rows and "read_back" in out["tell"]:
        out["code"] = await _hold(ctx, "voice:create_items", {"rows": rows})
    return out


async def _change(ctx: ToolContext, body: ChangeIn) -> dict[str, Any]:
    from app.services import agent_records as C

    if body.action not in C.ACTIONS:
        raise HTTPException(404, "unknown_action")
    if not _may(body.action, ctx):
        raise HTTPException(403, {"code": "forbidden", "message": "The owner or a manager does this."})
    return await C.build(ctx, body.action, C.merge(body.draft, body.said))


@router.post("/change-card")
async def change_card(business_id: uuid.UUID, body: ChangeIn, m: Member, user: Me, db: Db):
    """The form for a supplier, broker, category, item edit, receiving, damage, payment or bill change. Saves nothing."""
    return await _change(_ctx(business_id, m, db, user), body)


@router.post("/change-card/save")
async def change_card_save(business_id: uuid.UUID, body: ChangeIn, m: Member, user: Me, db: Db):
    """The Save button of that form: checked once more, then saved once."""
    ctx = _ctx(business_id, m, db, user)
    card = await _change(ctx, body)
    if not card["ready"]:
        raise HTTPException(422, {"code": "not_ready", "message": card["issues"][0]["message"] if card["issues"] else card["open"]["why"], "card": card})
    return await _save_change(ctx, body.action, body.draft)


async def _save_change(ctx: ToolContext, action: str, values: dict[str, Any]) -> dict[str, Any]:
    from app.services import agent_records as C

    try:
        out = await REGISTRY.execute_pending(_Pending(tool=action, args=values, business_id=ctx.business_id, user_id=ctx.user_id, expires_at=float("inf")), ctx)
    except ToolError as e:
        card = await C.build(ctx, action, values) if e.code == "not_ready" else None
        raise HTTPException(409, {"code": e.code, "message": str(e), "needs_tap": True, "card": card}) from e
    return {"saved": True, "tool": action, "id": out["id"], "to": out.get("to"), "say": {"en": out["note"], "ml": f"Save ചെയ്തു. {out['note']}"}}


@router.post("/live/change")
async def live_change(business_id: uuid.UUID, body: ChangeIn, m: Member, user: Me, db: Db):
    """The same form, filled by voice. Bills and payments get no code: they need a tap."""
    from app.services import agent_records as C

    ctx = _ctx(business_id, m, db, user)
    card = await _change(ctx, body)
    out: dict[str, Any] = {"card": card, "tell": C.tell(card)}
    if "read_back" in out["tell"]:
        out["code"] = await _hold(ctx, "voice:change", {"action": body.action, "values": card["values"]})
    return out


@router.post("/photo")
async def photo(business_id: uuid.UUID, body: PhotoIn, m: Member, user: Me, db: Db):
    """Read a notebook or bill, up to four pages, into forms to check. Saves nothing, and the photo is not kept."""
    from app.services import notebook_photo as N
    from app.services.bill_vision import decode_page
    from app.services.llm_failover import resolve_provider_keys

    ctx = _ctx(business_id, m, db, user)
    can_buy, can_add = _may("create_purchase", ctx), _may("create_item", ctx)
    if not can_buy and not can_add:
        raise HTTPException(403, "forbidden")
    pages, text = [decode_page(x) for x in body.images], body.text.strip()
    if None in pages:
        raise HTTPException(422, {"code": "not_a_photo", "message": "This file is not a photo that can be read. Use a JPG, a PNG or a short PDF."})
    if not pages and not text:
        raise HTTPException(422, {"code": "nothing_sent", "message": "Take a photo, or paste the text of the bill."})
    _enforce_cap(_PHOTO_LIMITER, user)
    cfg = await ai_setup.settings_for(db, business_id)
    key = (await resolve_provider_keys(cfg, db, business_id)).get("gemini") if cfg.enable_ai and cfg.enable_vision else None
    if not key:
        raise HTTPException(422, {"code": "photo_off", "message": "Photo reading is not set up. Ask the owner to add the Google AI key."})
    names = await L._names(db, business_id, True)
    data, used = await N.read(pages, [cfg.photo_model, cfg.gemini_model], key, N.prompt(business_today(), names.items, names.suppliers) + (N.text_part(text) if text and not pages else ""))
    if data is None:
        raise HTTPException(422, {"code": "photo_failed", "message": f"The {'photo' if pages else 'text'} could not be read now. Try again in a minute."})
    await ai_meter.note(business_id, user.id, N.FEATURE, [(used["model"], used["tokens_in"], used["tokens_out"])])
    bills = N.clean(data)
    out = await N.forms(ctx, bills, can_buy=can_buy, can_add=can_add)
    if not out["steps"]:
        out["message"] = ("All items on this page are already in the list." if out["known"] else "No new items were found on this page.") if bills else "No items could be read. Take the photo closer, flat and in good light." if pages else "No items were found in this text."
    return out


@router.post("/item-card")
async def item_card(business_id: uuid.UUID, body: FormIn, m: Member, user: Me, db: Db):
    """The same form for a typed chat or a photo, and after an edit by hand. Saves nothing."""
    from app.services import agent_item_card as I

    ctx = _ctx(business_id, m, db, user)
    if not _may("create_item", ctx):
        raise HTTPException(403, "forbidden")
    return (await I.build(ctx, I.merge(body.draft, body.said)))[0]


@router.post("/item-card/save")
async def item_card_save(business_id: uuid.UUID, body: FormIn, m: Member, user: Me, db: Db):
    """The Save button: checks everything once more, then saves all of them or none."""
    from app.services import agent_item_card as I

    ctx = _ctx(business_id, m, db, user)
    if not _may("create_item", ctx):
        raise HTTPException(403, "forbidden")
    card, rows = await I.build(ctx, body.draft)
    if rows is None:
        raise HTTPException(422, {"code": "not_ready", "message": card["issues"][0]["message"], "card": card})
    return await _save(ctx, "create_item", {"rows": rows})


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
    if tool == "change":
        from app.services import agent_records as C

        if not ai_risk.by_voice(args["action"]) or "read_back" not in C.tell(await C.build(ctx, args["action"], args["values"])) or not _may(args["action"], ctx):
            raise HTTPException(403, "forbidden")
        now_card = await C.build(ctx, args["action"], body.draft or {})
        if now_card["values"] != args["values"] or not now_card["ready"]:
            raise HTTPException(409, {"code": "read_again", "message": "The form changed after it was read. Read it again."})
        return await _save_change(ctx, args["action"], args["values"])
    if not _may(tool, ctx) or not ai_risk.by_voice(tool):
        raise HTTPException(403, "forbidden")
    if tool == "create_purchase":
        now = (await build_card(ctx, body.draft))[1] if body.draft is not None else None
        if now is None or not _same(now, args):
            raise HTTPException(409, {"code": "read_again", "message": "The form changed after it was read. Read it again."})
    if tool == "create_item":
        from app.services import agent_item_card as I

        now_rows = (await I.build(ctx, body.draft))[1] if body.draft is not None else None
        if now_rows != args.get("rows"):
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


async def _save_items(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    from app.services import agent_item_card as I

    try:
        items = await I.save(ctx, args["rows"])
    except ToolError as e:
        raise HTTPException(409, {"code": e.code, "message": str(e), "needs_tap": True}) from e
    if ctx.audit is not None:
        await ctx.audit("create_item", {"items": items[:40]})
    names = ", ".join(x["name"] for x in items[:2]) + (f" and {len(items) - 2} more" if len(items) > 2 else "")
    return {
        "saved": True, "tool": "create_item", "items": items, "undo_code": await _hold(ctx, UNDO_TOOL, {"item_ids": [x["id"] for x in items]}),
        "say": {"en": f"Saved: {names}.", "ml": f"Save ചെയ്തു: {names}."},
    }


async def _save(ctx: ToolContext, tool: str, args: dict[str, Any]) -> dict[str, Any]:
    if tool == "create_item":
        return await _save_items(ctx, args)
    learn = args.pop("learn", None)
    try:
        out = await REGISTRY.execute_pending(_Pending(tool=tool, args=args, business_id=ctx.business_id, user_id=ctx.user_id, expires_at=float("inf")), ctx)
    except ToolError as e:
        code = 409 if e.code == "duplicate_purchase" else 422
        raise HTTPException(code, {"code": e.code, "message": str(e) if str(e) != e.code else "The save did not go through.", "needs_tap": True}) from e
    res: dict[str, Any] = {"saved": True, "tool": tool}
    await learned_words.from_purchase(ctx.db, uuid.UUID(ctx.business_id), learn)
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
    if ids := pending.args.get("item_ids"):
        from app.services import agent_item_card as I

        try:
            await I.take_back(ctx, ids)
        except ToolError as e:
            raise HTTPException(409, {"code": e.code, "message": str(e)}) from e
        if ctx.audit is not None:
            await ctx.audit("undo_items", {"count": len(ids)})
        return {"undone": True, "what": "items"}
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
