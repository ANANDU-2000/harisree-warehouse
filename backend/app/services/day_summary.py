"""What happened in the warehouse and who did it, for some days. Used by the evening message and the staff and status answers."""

from __future__ import annotations

import uuid
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import CatalogItem, Membership, Supplier, TradePurchase, User
from app.models.stock_movement import StockMovement
from app.models.stock_physical_count import StockPhysicalCount
from app.models.user_session import StaffActivityLog
from app.services.business_time import day_end_utc, day_start_utc

# What a log line means in work a shop knows. Logins and account changes are not work.
WORK = {
    "PHYSICAL_STOCK_COUNT": "counts", "BARCODE_COUNT_VERIFY": "counts", "STOCK_AUDIT_LINE": "counts",
    "PURCHASE_ARRIVED": "deliveries", "PURCHASE_VERIFIED": "deliveries", "PURCHASE_STOCK_COMMITTED": "deliveries",
    "STOCK_UPDATE": "stock_changes", "USAGE_LOG": "stock_changes", "CHECKLIST_COMPLETE": "checklists",
}
WORK_WORDS = {
    "counts": ("count", "counts"), "deliveries": ("delivery", "deliveries"), "stock_changes": ("stock change", "stock changes"),
    "checklists": ("checklist", "checklists"), "bills": ("bill", "bills"), "items": ("new item", "new items"),
}


def _utc(d: datetime | None) -> datetime | None:
    return d.replace(tzinfo=timezone.utc) if d is not None and d.tzinfo is None else d


async def people_work(db: AsyncSession, business_id: uuid.UUID, a: date, b: date, user_id: uuid.UUID | None = None) -> list[dict[str, Any]]:
    """Everyone in the business with what they did, most work first. Work only: never pages or screens."""
    start, end = day_start_utc(a), day_end_utc(b)
    who = [Membership.business_id == business_id] + ([Membership.user_id == user_id] if user_id else [])
    people = (await db.execute(select(User.id, User.name, User.username, User.last_active_at, Membership.role).join(Membership, Membership.user_id == User.id).where(*who))).all()
    done: dict[uuid.UUID, Counter[str]] = defaultdict(Counter)
    last: dict[uuid.UUID, datetime] = {}
    items: dict[uuid.UUID, dict[str, int]] = defaultdict(dict)

    def saw(uid: uuid.UUID, at: datetime | None) -> None:
        at = _utc(at)
        if at and (uid not in last or at > last[uid]):
            last[uid] = at

    log = StaffActivityLog
    deliveries: dict[uuid.UUID, set[str]] = defaultdict(set)  # arrived, checked and added to stock is one delivery
    for uid, kind, name, details, at in (await db.execute(select(log.user_id, log.action_type, log.item_name, log.details, log.created_at).where(log.business_id == business_id, log.created_at >= start, log.created_at <= end))).all():
        saw(uid, at)
        work = WORK.get(kind)
        if work == "deliveries":
            deliveries[uid].add(str((details or {}).get("purchase_id") or at))
        elif work:
            done[uid][work] += 1
            if name:
                items[uid][name] = items[uid].get(name, 0) + 1
    for uid, ids in deliveries.items():
        done[uid]["deliveries"] = len(ids)
    for work, model, col, extra in (
        ("bills", TradePurchase, TradePurchase.user_id, [TradePurchase.status.notin_(("deleted", "cancelled", "draft"))]),
        ("items", CatalogItem, CatalogItem.created_by_user_id, [CatalogItem.deleted_at.is_(None)]),
    ):
        for uid, n, at in (await db.execute(select(col, func.count(), func.max(model.created_at)).where(model.business_id == business_id, col.is_not(None), model.created_at >= start, model.created_at <= end, *extra).group_by(col))).all():
            done[uid][work] += int(n)
            saw(uid, at)
    out = []
    for uid, name, username, active, role in people:
        c = done.get(uid, Counter())
        out.append({
            "id": str(uid), "name": (name or username or "Someone").strip(), "role": (role or "").lower(), "work": dict(c), "total": sum(c.values()),
            "last_work": last.get(uid), "last_active": max([d for d in (_utc(active), last.get(uid)) if d], default=None), "items": list(items.get(uid, {}))[:5],
        })
    return sorted(out, key=lambda p: (-p["total"], p["name"].lower()))


def work_words(work: dict[str, int]) -> str:
    parts = [f"{n} {WORK_WORDS[k][0 if n == 1 else 1]}" for k, n in sorted(work.items(), key=lambda x: -x[1]) if n and k in WORK_WORDS]
    return ", ".join(parts) or "No work recorded"


async def day_facts(db: AsyncSession, business_id: uuid.UUID, a: date, b: date) -> dict[str, Any]:
    from app.routers.stock.stock_adjustments import physical_counts_summary
    from app.services.agent_actions import low_stock_snapshot

    start, end = day_start_utc(a), day_end_utc(b)
    if not any([(await db.execute(select(M.id).where(M.business_id == business_id).limit(1))).first() for M in (StockMovement, StockPhysicalCount)]):
        return {"any_stock": False}
    member = (await db.execute(select(Membership).where(Membership.business_id == business_id, Membership.role == "owner").limit(1))).scalar_one_or_none()
    counts = await physical_counts_summary(business_id, db, member, date_from=a, date_to=b)
    sc = StockPhysicalCount
    counters = (await db.execute(select(func.count(func.distinct(sc.counted_by))).where(sc.business_id == business_id, sc.counted_at >= start, sc.counted_at <= end))).scalar_one()
    p = TradePurchase
    live = p.status.notin_(("deleted", "cancelled", "draft"))
    received = [r[0] for r in (await db.execute(select(p.human_id).where(p.business_id == business_id, live, p.stock_committed_at >= start, p.stock_committed_at <= end).order_by(p.stock_committed_at))).all()]
    bills, spend = (await db.execute(select(func.count(), func.coalesce(func.sum(p.total_amount), 0)).where(p.business_id == business_id, live, p.created_at >= start, p.created_at <= end))).one()

    async def new(model: Any, *extra: Any) -> list[str]:
        return [r[0] for r in (await db.execute(select(model.name).where(model.business_id == business_id, model.created_at >= start, model.created_at <= end, *extra).order_by(model.created_at.desc()).limit(200))).all()]

    return {
        "any_stock": True,
        "counted": counts["items_counted"], "counters": int(counters or 0), "not_counted": counts["items_not_counted"],
        "sold": sorted((r for r in counts["items"] if r["sold"] > 0), key=lambda r: -r["sold"]),
        "received": received, "bills": int(bills), "spend": float(spend or 0),
        "new_items": await new(CatalogItem, CatalogItem.deleted_at.is_(None)), "new_suppliers": await new(Supplier),
        "low": await low_stock_snapshot(db, business_id, limit=3),
        "people": [x for x in await people_work(db, business_id, a, b) if x["total"]],
    }


def _names(names: list[str], n: int = 2) -> str:
    return ", ".join(names[:n]) + (f" and {len(names) - n} more" if len(names) > n else "")


def words(f: dict[str, Any]) -> tuple[str, str]:
    """(for everyone who gets it, the money line for the owner)."""
    from app.services.agent_reports import amount, inr
    from app.services.stock_count_alerts import clock

    def many(n: int, one: str, more: str) -> str:
        return f"{n} {one if n == 1 else more}"

    out = [f"Counted: {many(f['counted'], 'item', 'items')} by {many(f['counters'], 'person', 'people')}, {f['not_counted']} not counted." if f["counted"] else f"Nobody counted stock today. {many(f['not_counted'], 'item', 'items')} to count."]
    if f["sold"]:
        out.append("Sold or missing: " + _names([f"{r['name']} {amount(r['sold'], r['unit'])}" for r in f["sold"]], 3) + ".")
    if f["received"]:
        out.append(f"Received: {_names(f['received'], 3)}.")
    added = [many(f["bills"], "bill", "bills")] if f["bills"] else []
    added += [f"{many(len(f['new_items']), 'item', 'items')} ({_names(f['new_items'])})"] if f["new_items"] else []
    added += [f"{many(len(f['new_suppliers']), 'supplier', 'suppliers')} ({_names(f['new_suppliers'])})"] if f["new_suppliers"] else []
    if added:
        out.append("New: " + ", ".join(added) + ".")
    if f["low"]["count"]:
        out.append(f"Low: {many(f['low']['count'], 'item', 'items')}, first {_names([i['name'] for i in f['low']['items']])}.".replace(" and 1 more", ""))
    if f["people"]:
        out.append("Worked: " + _names([f"{p['name']} ({work_words(p['work'])}, last {clock(p['last_work'])})" for p in f["people"]], 4) + ".")
    return "\n".join(out), f"\nBought: {inr(f['spend'])}." if f["bills"] else ""
