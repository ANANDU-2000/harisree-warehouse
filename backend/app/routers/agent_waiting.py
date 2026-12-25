"""Waiting for you: changes an outside AI tool (Claude, ChatGPT) prepared. Only a Save tap in Harisree makes one real.

The AI tool can only add to this list. Everything is checked again at Save, and one request makes one record at most."""
from __future__ import annotations

import json
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import get_current_user, require_membership
from app.models import AgentPendingAction, Membership, User
from app.models.notification import AppNotification
from app.models.user_session import StaffActivityLog
from app.routers import agent_live as LIVE
from app.routers.agent_tools import ACTIVITY_CODE, REGISTRY, DbPendingStore, _ctx
from app.services import ai_risk
from app.services import agent_item_card as ITEMS
from app.services import agent_purchase_card as BUY
from app.services import agent_records as RECORDS
from app.services import notebook_photo as PHOTO
from app.services.tool_registry import ToolContext, ToolError, _Pending

router = APIRouter(prefix="/v1/businesses/{business_id}/agent/pending", tags=["agent"])

WAIT_HOURS = 24
MAX_WAITING = 50
MAX_SIZE = 30_000  # letters in one request
BILL = "prepare_bill"  # a whole bill an AI tool read from a photo: new items first, then the purchases
KINDS = {BILL: "bill", "create_purchase": "purchase", "create_item": "item", **{a: "change" for a in RECORDS.ACTIONS}}
WORDS = {
    BILL: "a bill",
    "create_purchase": "a purchase", "create_item": "a new item", "create_supplier": "a new supplier", "create_broker": "a new broker", "edit_supplier": "a change of a supplier", "edit_broker": "a change of a broker", "create_category": "a new category",
    "create_subcategory": "a new subcategory", "edit_item": "a change to an item", "receive_goods": "goods received", "report_damage": "damaged goods", "tell_owner": "a message to the owner", "supplier_payment": "a supplier payment",
    "edit_purchase": "a change to a bill", "cancel_purchase": "a bill to cancel", "delete_item": "an item to delete", "delete_supplier": "a supplier to delete", "delete_broker": "a broker to delete", "delete_category": "a category to delete", "record_physical_count": "a stock count", "adjust_stock": "a stock change", "mark_purchase_arrived": "an arrived delivery",
}

Member = Annotated[Membership, Depends(require_membership)]
Me = Annotated[User, Depends(get_current_user)]
Db = Annotated[AsyncSession, Depends(get_db)]


def _asks(card: dict[str, Any]) -> str:
    """What is missing on a purchase or item form, with the names to choose from."""
    out = [i["message"] for i in card["issues"][:6]]
    people = [card.get("supplier"), card.get("broker"), *(ln.get("item") or ln.get("type") for ln in card["lines"])]
    out += [f"{r['name']}: {'; '.join(c['name'] for c in r['candidates'][:6])}?" for r in people if r and r.get("state") == "choose" and r.get("candidates")]
    return " ".join(out)


async def _fill(ctx: ToolContext, tool: str, args: dict[str, Any], *, first: bool) -> tuple[dict[str, Any], dict[str, Any], str]:
    """(form, what to keep, one line for the list). At the first call a form with gaps is refused, so the AI tool asks the person."""
    kind = KINDS.get(tool)
    if kind == "purchase":
        card = (await BUY.build_card(ctx, args))[0]
        if first and not card["ready"]:
            raise ToolError("need_more", _asks(card))
        keep = {**args, "request_id": card["request_id"], "purchase_date": card["purchase_date"]}
        if card["ready"] and first:  # the names are found: keep the exact ones
            keep |= {"supplier_id": card["supplier"]["id"], "supplier": card["supplier"]["name"]}
            keep["lines"] = [{**ln, "catalog_item_id": c["item"]["id"]} for ln, c in zip(args["lines"], card["lines"], strict=True)]
        items = ", ".join(ln["item"]["name"] for ln in card["lines"][:2]) + (f" and {len(card['lines']) - 2} more" if len(card["lines"]) > 2 else "")
        return card, keep, f"{card['supplier']['name']}: {items}"
    if kind == "item":
        draft = ITEMS.merge({}, ITEMS.said_in(args)) if first else args
        card, rows = await ITEMS.build(ctx, draft)
        if first and rows is None:
            raise ToolError("need_more", _asks(card))
        names = [ln["name"] for ln in card["lines"]]
        return card, {**draft, "request_id": card["request_id"]}, ", ".join(names[:2]) + (f" and {len(names) - 2} more" if len(names) > 2 else "")
    if kind == "change":
        card = await RECORDS.build(ctx, tool, args)
        if first and not card["ready"]:
            raise ToolError("need_more", RECORDS.question(card))
        return card, card["values"], RECORDS.summary(tool, card["values"]).split(": ", 1)[-1]
    t = REGISTRY._get(tool, ctx)
    ready = await t.prepare(ctx, args) if t.prepare else dict(args)
    text = t.summarize(ready) if t.summarize else t.description
    return {"text": text, "args": ready}, args, text


async def hold(ctx: ToolContext, tool: str, args: dict[str, Any], source: str) -> dict[str, Any]:
    """Keep a change an AI tool prepared, and tell the person. Raises ToolError with words the AI tool can ask."""
    t = REGISTRY._get(tool, ctx)
    if not t.writes:
        raise ToolError("not_a_write", tool)
    if not ai_risk.by_tap(tool):
        raise ToolError("forbidden", tool)
    REGISTRY._check_args(t, args)
    if len(json.dumps(args, default=str)) > MAX_SIZE:
        raise ToolError("too_long", "This is too long for one request. Send fewer lines.")
    if tool == "create_purchase":
        args = {**args, "ask_rates": True}  # a price nobody said is asked for, not filled in
    _, keep, about = await _fill(ctx, tool, args, first=True)
    return await _keep(ctx, tool, keep, about, source)


def _may_bill(ctx: ToolContext) -> tuple[bool, bool]:
    return LIVE._may("create_purchase", ctx), LIVE._may("create_item", ctx)


async def _bill_steps(ctx: ToolContext, draft: dict[str, Any], seed: uuid.UUID) -> list[dict[str, Any]]:
    can_buy, can_add = _may_bill(ctx)
    return (await PHOTO.forms(ctx, PHOTO.clean(draft), can_buy=can_buy, can_add=can_add, seed=seed))["steps"]


async def hold_bill(ctx: ToolContext, args: dict[str, Any], source: str) -> dict[str, Any]:
    """A bill the AI tool read from a photo. Gaps and new items are fine here: the person fills them in on the form."""
    if not any(_may_bill(ctx)):
        raise ToolError("forbidden", BILL)
    if len(json.dumps(args, default=str)) > MAX_SIZE:
        raise ToolError("too_long", "This is too long for one request. Send fewer pages.")
    bills = PHOTO.clean(args)
    if not bills:
        raise ToolError("no_lines", "No items arrived. Send bills: a list, each with supplier and lines, each line with item, qty, unit and buy.")
    steps = await _bill_steps(ctx, args, uuid.uuid4())
    if not steps:
        raise ToolError("nothing_new", "All of these items are already in Harisree and there is no purchase to prepare.")
    buys = [s["card"] for s in steps if s["kind"] == "purchase"]
    new = [ln["name"] for s in steps if s["kind"] == "items" for ln in s["card"]["lines"]]
    who = [b["supplier"] or "Supplier not clear" for b in bills]
    count = sum(len(b["lines"]) for b in bills)
    about = f"{', '.join(dict.fromkeys(who[:3]))}: {count} {'item' if count == 1 else 'items'}"
    out = await _keep(ctx, BILL, {"bills": args["bills"]}, about, source)
    return {**out, "new_items": new, "to_fill_in": list(dict.fromkeys(i["message"] for c in buys for i in c["issues"] if not any(n in i["message"] for n in new)))[:12], "totals": [{"supplier": c["supplier"]["name"], "total": c["total"]} for c in buys if c["total"] is not None]}


async def _keep(ctx: ToolContext, tool: str, keep: dict[str, Any], about: str, source: str) -> dict[str, Any]:
    from app.services.notification_emitter import CATEGORY_SYSTEM, PRIORITY_HIGH, emit_notification

    db, bid, uid = ctx.db, uuid.UUID(ctx.business_id), uuid.UUID(ctx.user_id)
    now = datetime.now(timezone.utc)
    await db.execute(delete(AgentPendingAction).where(AgentPendingAction.business_id == bid, AgentPendingAction.expires_at < now).execution_options(synchronize_session=False))
    mine = (await db.execute(select(AgentPendingAction).where(AgentPendingAction.business_id == bid, AgentPendingAction.user_id == uid, AgentPendingAction.source.is_not(None)))).scalars().all()

    def same(a: dict[str, Any]) -> dict[str, Any]:
        return {k: v for k, v in a.items() if k != "request_id"}

    for row in mine:  # the AI tool sent the same thing twice
        if row.tool == tool and same(row.args_json.get("draft") or {}) == same(keep):
            await db.commit()
            return {"id": str(row.id), "about": about, "again": True}
    if len(mine) >= MAX_WAITING:
        await db.commit()
        raise ToolError("too_many_waiting", f"{MAX_WAITING} changes already wait in the Harisree app. The user must save or reject some first.")
    row = AgentPendingAction(id=uuid.uuid4(), token_hash=DbPendingStore._hash(secrets.token_urlsafe(24)), business_id=bid, user_id=uid, tool=tool, args_json={"draft": keep, "about": about[:300]}, source=source[:80], expires_at=now + timedelta(hours=WAIT_HOURS))
    rid = str(row.id)
    db.add(row)
    await db.flush()
    await emit_notification(db, business_id=bid, user_ids=[uid], kind="ai_waiting", title=f"{source} prepared {WORDS.get(tool, 'a change')}", body=f"{about[:300]}. Check it, then Save or Reject.", priority=PRIORITY_HIGH,
                            category=CATEGORY_SYSTEM, dedupe_key=f"waiting:{rid}", action_route=f"/waiting?open={rid}")
    await db.commit()
    return {"id": rid, "about": about, "again": False}


def _out(row: AgentPendingAction) -> dict[str, Any]:
    words = WORDS.get(row.tool, "a change")
    at = lambda d: (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).isoformat()  # noqa: E731
    return {"id": str(row.id), "tool": row.tool, "kind": KINDS.get(row.tool, "plain"), "title": (words[2:] if words.startswith("a ") else words[3:] if words.startswith("an ") else words).capitalize(),
            "about": str(row.args_json.get("about") or ""), "source": row.source, "created_at": at(row.created_at), "expires_at": at(row.expires_at)}


def _mine(business_id: uuid.UUID, m: Membership) -> list[Any]:
    return [AgentPendingAction.business_id == business_id, AgentPendingAction.user_id == m.user_id, AgentPendingAction.source.is_not(None), AgentPendingAction.expires_at >= datetime.now(timezone.utc)]


async def _row(db: AsyncSession, business_id: uuid.UUID, m: Membership, pending_id: uuid.UUID) -> AgentPendingAction:
    row = (await db.execute(select(AgentPendingAction).where(AgentPendingAction.id == pending_id, *_mine(business_id, m)))).scalar_one_or_none()
    if row is None:
        raise HTTPException(410, {"code": "gone", "message": "This was already saved or rejected, or it is older than a day."})
    return row


async def _seen(db: AsyncSession, business_id: uuid.UUID, pending_id: uuid.UUID) -> None:
    """The alert about it is done too."""
    await db.execute(update(AppNotification).where(AppNotification.business_id == business_id, AppNotification.dedupe_key == f"waiting:{pending_id}", AppNotification.read_at.is_(None)).values(read_at=datetime.now(timezone.utc)))


@router.get("")
async def waiting(business_id: uuid.UUID, m: Member, db: Db):
    rows = (await db.execute(select(AgentPendingAction).where(*_mine(business_id, m)).order_by(AgentPendingAction.created_at.desc()).limit(MAX_WAITING))).scalars().all()
    return [_out(r) for r in rows]


@router.get("/saved")
async def saved_before(business_id: uuid.UUID, m: Member, db: Db):
    """The last changes this person saved from the list: what, through which AI tool, when."""
    rows = (await db.execute(select(StaffActivityLog).where(StaffActivityLog.business_id == business_id, StaffActivityLog.user_id == m.user_id, StaffActivityLog.action_type == ACTIVITY_CODE).order_by(StaffActivityLog.created_at.desc()).limit(200))).scalars().all()
    out = [{"about": r.item_name or "", "source": r.details["source"], "at": (r.created_at if r.created_at.tzinfo else r.created_at.replace(tzinfo=timezone.utc)).isoformat()} for r in rows if (r.details or {}).get("source")]
    return out[:20]


@router.get("/{pending_id}")
async def open_waiting(business_id: uuid.UUID, pending_id: uuid.UUID, m: Member, user: Me, db: Db):
    """The filled form, checked against today's stock, rates and names."""
    row = await _row(db, business_id, m, pending_id)
    ctx = _ctx(business_id, m, db, user)
    if not (any(_may_bill(ctx)) if row.tool == BILL else LIVE._may(row.tool, ctx)):
        raise HTTPException(403, "forbidden")
    out = _out(row)
    if row.tool == BILL:
        steps = await _bill_steps(ctx, dict(row.args_json.get("draft") or {}), row.id)
        return {**out, "card": {"steps": steps} if steps else None, "problem": "" if steps else "All of this is already in Harisree."}
    try:
        card, _, _ = await _fill(ctx, row.tool, dict(row.args_json.get("draft") or {}), first=False)
    except ToolError as e:
        return {**out, "card": None, "problem": str(e)}
    return {**out, "card": {"text": card["text"]} if out["kind"] == "plain" else card, "problem": ""}


class SaveIn(BaseModel):
    draft: dict[str, Any] = Field(default_factory=dict)  # the form as it is on the screen
    allow_duplicate: bool = False
    text: str = Field(default="", max_length=2000)  # a change without a form: the words the person saw
    step: Literal["items", "purchase"] | None = None  # one form of a bill


@router.post("/{pending_id}/save")
async def save_waiting(business_id: uuid.UUID, pending_id: uuid.UUID, body: SaveIn, m: Member, user: Me, db: Db):
    """The Save tap. The request is taken off the list first, so a second tap or a second phone finds nothing to save."""
    row = await _row(db, business_id, m, pending_id)
    seen = _out(row)
    if row.tool == BILL:
        return await _save_step(_ctx(business_id, m, db, user, source=row.source, about=f"{seen['title']}: {seen['about']}"), row, body)
    ctx = _ctx(business_id, m, db, user, source=row.source, about=f"{seen['title']}: {seen['about']}")
    if not LIVE._may(row.tool, ctx):
        raise HTTPException(403, "forbidden")
    keep = {c.key: getattr(row, c.key) for c in AgentPendingAction.__table__.columns}
    kind = KINDS.get(row.tool, "plain")
    held = dict(row.args_json.get("draft") or {})
    if (await db.execute(delete(AgentPendingAction).where(AgentPendingAction.id == pending_id))).rowcount != 1:
        await db.rollback()
        raise HTTPException(410, {"code": "gone", "message": "This was already saved or rejected."})
    await db.commit()
    try:
        out = await _do(ctx, keep["tool"], kind, body, held)
    except BaseException:  # nothing was saved: it goes on waiting
        await db.rollback()
        db.add(AgentPendingAction(**keep))
        await db.commit()
        raise
    await _seen(db, business_id, pending_id)
    await db.commit()
    return out


async def _save_step(ctx: ToolContext, row: AgentPendingAction, body: SaveIn) -> dict[str, Any]:
    """One form of a bill. The bill goes on waiting until its last form is done, and each form makes one record only."""
    tool, kind = ("create_purchase", "purchase") if body.step == "purchase" else ("create_item", "item")
    if body.step is None or not LIVE._may(tool, ctx):
        raise HTTPException(403, "forbidden")
    rid = str(body.draft.get("request_id") or "")
    if rid not in {PHOTO.step_id(row.id, i, body.step) for i in range(PHOTO.MAX_BILLS)}:
        raise HTTPException(422, {"code": "not_this_bill", "message": "Open this bill again from the list."})
    return await _do(ctx, tool, kind, body, {"request_id": rid})


async def _do(ctx: ToolContext, tool: str, kind: str, body: SaveIn, held: dict[str, Any]) -> dict[str, Any]:
    if kind == "purchase":
        out = await BUY.save_card(ctx, {**body.draft, "request_id": held["request_id"]}, body.allow_duplicate)
        return {"say": {"en": out.get("note") or "Saved."}, "to": f"/purchase/detail/{out['id']}"}
    if kind == "item":
        card, rows = await ITEMS.build(ctx, body.draft)
        if rows is None:
            raise HTTPException(422, {"code": "not_ready", "message": card["issues"][0]["message"], "card": card})
        return await LIVE._save_items(ctx, {"rows": rows})
    if kind == "change":
        card = await RECORDS.build(ctx, tool, body.draft)
        if not card["ready"]:
            raise HTTPException(422, {"code": "not_ready", "message": RECORDS.question(card), "card": card})
        return await LIVE._save_change(ctx, tool, body.draft)
    try:
        now, _, _ = await _fill(ctx, tool, held, first=False)
        if now["text"] != body.text:
            raise HTTPException(409, {"code": "changed", "message": "The stock changed since you opened this. Check it again.", "card": {"text": now["text"]}})
        await REGISTRY.execute_pending(_Pending(tool=tool, args=now["args"], business_id=ctx.business_id, user_id=ctx.user_id, expires_at=float("inf")), ctx)
    except ToolError as e:
        raise HTTPException(422, {"code": e.code, "message": str(e)}) from e
    return {"say": {"en": "Saved."}, "to": None}


@router.delete("/{pending_id}", status_code=204)
async def reject_waiting(business_id: uuid.UUID, pending_id: uuid.UUID, m: Member, db: Db):
    await db.execute(delete(AgentPendingAction).where(AgentPendingAction.id == pending_id, AgentPendingAction.business_id == business_id, AgentPendingAction.user_id == m.user_id, AgentPendingAction.source.is_not(None)))
    await _seen(db, business_id, pending_id)
    await db.commit()
