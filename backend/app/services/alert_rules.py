"""When an alert may ring a phone. It is always in the list; ringing is decided here.

- 9 pm to 7 am: it waits, and everything that waited comes together at 7.
- Three rang in the last five minutes: the next ones come together, as one.
- The same item rang just now: once is enough.
- The person switched this kind off: it stays in the list, silent."""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import BusinessSetting, TradePurchase
from app.models.notification import AppNotification
from app.services.business_time import business_tz

NIGHT_FROM, NIGHT_TO = 21, 7
AT_ONCE, WINDOW = 3, timedelta(minutes=5)
SOON = timedelta(minutes=1)  # a new order can still be undone

# key: (what the switch is called, the kinds behind it, also for staff)
GROUPS: dict[str, tuple[str, tuple[str, ...], bool]] = {
    "stock": ("An item is finished or low", ("low_stock", "opening_stock", "stock_mismatch"), True),
    "counts": ("A count is far off, or damage", ("count_mismatch", "stock_variance", "staff_system_stock_edit", "damage_report", "damage_acknowledged"), False),
    "goods": ("Orders and goods", ("order_new", "order_cancelled", "delivery_idle", "supplier_delayed", "delivery_pending", "delivery_dispatched", "delivery_arrived", "delivery_received", "delivery_assigned", "delivery_verified", "delivery_ready_to_commit", "stock_committed"), True),
    "money": ("Bills, prices and payments", ("bill_removed", "rate_change", "payment_due_soon"), False),
    "people": ("Messages from staff", ("staff_message",), False),
    "summary": ("Morning and evening summary", ("daily_summary", "evening_summary"), False),
    "app": ("App, backup and WhatsApp", ("app_problem", "whatsapp_failed"), False),
}
_GROUP_OF = {k: g for g, (_label, kinds, _staff) in GROUPS.items() for k in kinds}
_ANY_TIME = frozenset({"ai_waiting"})  # the person asked for it a moment ago
_ALWAYS = frozenset({"staff_message"})  # never swallowed because the same item rang


def _key(user_id: uuid.UUID) -> str:
    return f"alerts:{user_id}"


def _clean(v: dict[str, Any] | None) -> dict[str, Any]:
    v = v or {}
    return {"off": [g for g in v.get("off") or [] if g in GROUPS], "speak": v.get("speak") is not False}


async def choices(db: AsyncSession, business_id: uuid.UUID, user_ids: list[uuid.UUID]) -> dict[uuid.UUID, dict[str, Any]]:
    rows = {k: v for k, v in (await db.execute(select(BusinessSetting.key, BusinessSetting.value).where(BusinessSetting.business_id == business_id, BusinessSetting.key.in_([_key(u) for u in user_ids])))).all()} if user_ids else {}
    return {u: _clean(rows.get(_key(u))) for u in user_ids}


async def choose(db: AsyncSession, business_id: uuid.UUID, user_id: uuid.UUID, off: list[str], speak: bool) -> dict[str, Any]:
    row = await db.get(BusinessSetting, (business_id, _key(user_id)))
    value = _clean({"off": off, "speak": speak})
    if row is None:
        db.add(BusinessSetting(business_id=business_id, key=_key(user_id), value=value))
    else:
        row.value = value
    await db.commit()
    return value


def night(now: datetime | None = None) -> bool:
    h = (now or datetime.now(timezone.utc)).astimezone(business_tz()).hour
    return h >= NIGHT_FROM or h < NIGHT_TO


def is_off(kind: str, choice: dict[str, Any]) -> bool:
    return _GROUP_OF.get(kind) in choice["off"]


async def who_rings(db: AsyncSession, business_id: uuid.UUID, rows: list[AppNotification]) -> list[uuid.UUID]:
    """The people whose phone rings now for these new rows (one for each person). The rest wait, or stay silent."""
    if not rows:
        return []
    now, kind = datetime.now(timezone.utc), rows[0].kind
    chosen = await choices(db, business_id, [r.user_id for r in rows])
    before: dict[uuid.UUID, list[uuid.UUID | None]] = {}
    fresh = {r.id for r in rows}
    N = AppNotification
    for i, uid, item, p in (await db.execute(select(N.id, N.user_id, N.related_item_id, N.payload).where(N.business_id == business_id, N.user_id.in_([r.user_id for r in rows]), N.created_at >= now - WINDOW))).all():
        if i not in fresh and (p or {}).get("rang"):
            before.setdefault(uid, []).append(item)
    out = []
    for r in rows:
        got = before.get(r.user_id, [])
        if is_off(kind, chosen[r.user_id]) or (r.related_item_id and r.related_item_id in got and kind not in _ALWAYS):
            continue
        wait = kind == "order_new" or (kind not in _ANY_TIME and (night() or len(got) >= AT_ONCE))
        r.payload = {**(r.payload or {}), ("held" if wait else "rang"): True}
        if not wait:
            out.append(r.user_id)
    await db.flush()
    return out


async def send_waiting(db: AsyncSession) -> int:
    """Every minute by day: what waited, one message for each person. An order that was undone meanwhile is forgotten."""
    from app.services.push_sender import send_push_to_users

    if night():
        return 0
    now, N = datetime.now(timezone.utc), AppNotification
    rows = [n for n in (await db.execute(select(N).where(N.created_at >= now - timedelta(hours=14), N.payload["held"].as_boolean().is_(True)).order_by(N.created_at.desc()))).scalars()]
    people: dict[tuple[uuid.UUID, uuid.UUID], list[AppNotification]] = {}
    for n in rows:
        at = n.created_at if n.created_at.tzinfo else n.created_at.replace(tzinfo=timezone.utc)
        if n.kind == "order_new":
            if now - at < SOON:
                continue
            bill = await db.get(TradePurchase, n.related_purchase_id) if n.related_purchase_id else None
            if bill is None or (bill.status or "").lower() in ("deleted", "cancelled"):
                await db.delete(n)
                continue
        n.payload = {**{k: v for k, v in (n.payload or {}).items() if k != "held"}, "rang": True}
        if n.read_at is None:
            people.setdefault((n.business_id, n.user_id), []).append(n)
    await db.commit()  # taken before it is sent: a second worker or a restart never rings twice
    sent = 0
    for (bid, uid), mine in people.items():
        if len(mine) == 1:
            title, body, url = mine[0].title, mine[0].body, mine[0].action_route
        else:
            title, url = f"{len(mine)} alerts", "/notifications"
            body = ". ".join(n.title for n in mine[:3]) + (f". And {len(mine) - 3} more." if len(mine) > 3 else ".")
        sent += await send_push_to_users(db, business_id=bid, user_ids=[uid], title=title, body=body, url=url)
    if people:
        await db.commit()
    return sent
