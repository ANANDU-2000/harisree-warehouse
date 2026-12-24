"""One-tap Receive: arrival, checked quantities and stock in a single transaction.

Goods can reach System or the shelf count before anyone taps Receive, so the screen asks and this module settles it:

* staff already quick-added them: the quick add is reversed when the bill's goods go in;
* staff already counted them: the goods are booked just before that count, so in hand stays as counted.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import CatalogItem, TradePurchase, User
from app.models.staff_purchase_log import StaffPurchaseLog
from app.models.stock_movement import StockMovement
from app.models.stock_physical_count import StockPhysicalCount
from app.schemas.trade_purchases import (
    ReceiveCheckOut,
    ReceiveCountOut,
    ReceiveQuickAddOut,
    TradePurchaseOut,
    TradePurchaseReceiveIn,
)
from app.services import decimal_precision as dp
from app.services import trade_purchase_service as tps
from app.services.staff_audit import log_staff_activity_best_effort
from app.services.stock_movement_service import apply_stock_movement_with_retry

utcnow = tps.utcnow
QUICK_ADD = "staff_purchase_log"
_COUNT_WINDOW = timedelta(hours=36)
_QUICK_ADD_WINDOW = timedelta(days=14)
_RECEIVERS = ("owner", "admin", "manager", "super_admin")


def _utc(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _reverse_key(log_id: uuid.UUID) -> str:
    return f"billed:staff-purchase:{log_id}"


async def _open_quick_adds(db: AsyncSession, tp: TradePurchase, item_ids: list[uuid.UUID]) -> list[StaffPurchaseLog]:
    """Quick adds of this bill's items that no bill has replaced yet."""
    logs = (
        await db.execute(
            select(StaffPurchaseLog)
            .where(
                StaffPurchaseLog.business_id == tp.business_id,
                StaffPurchaseLog.item_id.in_(item_ids),
                StaffPurchaseLog.stock_movement_id.is_not(None),
                StaffPurchaseLog.created_at >= _utc(tp.created_at) - _QUICK_ADD_WINDOW,
            )
            .order_by(StaffPurchaseLog.created_at)
        )
    ).scalars().all()
    if not logs:
        return []
    done = set(
        (
            await db.execute(
                select(StockMovement.idempotency_key).where(
                    StockMovement.business_id == tp.business_id,
                    StockMovement.idempotency_key.in_([_reverse_key(x.id) for x in logs]),
                )
            )
        ).scalars()
    )
    # Undone by staff straight after adding: System already lost it.
    undone = set(
        (
            await db.execute(
                select(StockMovement.source_id).where(
                    StockMovement.business_id == tp.business_id,
                    StockMovement.source_type == "undo",
                    StockMovement.item_id.in_(item_ids),
                )
            )
        ).scalars()
    )
    if undone:
        from app.models.stock_adjustment import StockAdjustmentLog

        gone = {
            (iid, _utc(at))
            for iid, at in (
                await db.execute(
                    select(StockAdjustmentLog.item_id, StockAdjustmentLog.updated_at).where(StockAdjustmentLog.id.in_(undone))
                )
            ).all()
        }
        moves = (
            await db.execute(select(StockMovement).where(StockMovement.id.in_([x.stock_movement_id for x in logs])))
        ).scalars()
        dead = {m.id for m in moves if (m.item_id, _utc(m.created_at)) in gone}
        logs = [x for x in logs if x.stock_movement_id not in dead]
    return [x for x in logs if _reverse_key(x.id) not in done]


async def _recent_counts(
    db: AsyncSession, tp: TradePurchase, items: dict[uuid.UUID, CatalogItem]
) -> dict[uuid.UUID, StockPhysicalCount]:
    """The last count per item, when it could have included these goods and nothing moved since."""
    since = max(_utc(tp.created_at), utcnow() - _COUNT_WINDOW)
    rows = (
        await db.execute(
            select(StockPhysicalCount)
            .where(StockPhysicalCount.business_id == tp.business_id, StockPhysicalCount.item_id.in_(list(items)))
            .order_by(StockPhysicalCount.counted_at)
        )
    ).scalars().all()
    last = {c.item_id: c for c in rows}
    return {
        iid: c
        for iid, c in last.items()
        if _utc(c.counted_at) >= since and Decimal(c.system_qty) == Decimal(items[iid].current_stock or 0)
    }


async def _bill_items(db: AsyncSession, tp: TradePurchase) -> dict[uuid.UUID, CatalogItem]:
    ids = {li.catalog_item_id for li in tp.lines if li.catalog_item_id}
    if not ids:
        return {}
    rows = await db.execute(
        select(CatalogItem).where(CatalogItem.business_id == tp.business_id, CatalogItem.id.in_(ids))
    )
    return {it.id: it for it in rows.scalars()}


async def receive_check(db: AsyncSession, business_id: uuid.UUID, purchase_id: uuid.UUID) -> ReceiveCheckOut | None:
    """What the Receive screen must ask before stock goes in."""
    tp = await tps._load_trade_purchase(db, business_id, purchase_id)
    if not tp:
        return None
    items = await _bill_items(db, tp)
    if not items:
        return ReceiveCheckOut()
    return ReceiveCheckOut(
        counts=[
            ReceiveCountOut(
                item_id=iid, item_name=items[iid].name, counted_qty=c.counted_qty, unit=c.stock_unit,
                counted_at=_utc(c.counted_at), counted_by=c.counted_by_name,
            )
            for iid, c in (await _recent_counts(db, tp, items)).items()
        ],
        quick_adds=[
            ReceiveQuickAddOut(
                id=x.id, item_id=x.item_id, item_name=x.item_name, qty=x.qty, unit=x.unit, added_at=_utc(x.created_at),
                added_by=x.created_by_name, same_supplier=x.supplier_id is None or x.supplier_id == tp.supplier_id,
            )
            for x in await _open_quick_adds(db, tp, list(items))
        ],
    )


async def receive_trade_purchase(
    db: AsyncSession, business_id: uuid.UUID, purchase_id: uuid.UUID, user: User, role: str, body: TradePurchaseReceiveIn
) -> TradePurchaseOut | None:
    """Owner, admin and manager: goods go into System now. Staff: the same when nothing is short, else the owner confirms."""
    from app.services.agent_reports import amount
    from app.services.stock_count_alerts import clock

    await tps._advisory_xact_lock(db, f"tp_commit:{business_id}:{purchase_id}")
    tp = await tps._load_trade_purchase(db, business_id, purchase_id)
    if not tp:
        return None
    if (tp.status or "").lower() in ("deleted", "cancelled", "draft"):
        raise ValueError("This bill cannot be received")
    stage = tps._delivery_status(tp)
    if stage == "stock_committed":
        return tps.trade_purchase_to_out(tp, stock_updates=[])

    given = {li.line_id: li for li in body.lines}
    unknown = set(given) - {li.id for li in tp.lines}
    if unknown:
        raise ValueError("The bill changed. Open it again before receiving")
    items = await _bill_items(db, tp)
    counts = await _recent_counts(db, tp, items)
    quick = {x.id: x for x in await _open_quick_adds(db, tp, list(items))} if items else {}

    total, short, less = Decimal(0), False, []
    for row in tp.lines:
        g = given.get(row.id)
        got = Decimal(g.received_qty) if g else Decimal(row.qty or 0)
        row.received_qty = dp.qty(got)
        if g:
            row.damaged_qty = dp.qty(g.damaged_qty)
            row.return_qty = dp.qty(g.return_qty)
        total += got
        if got < Decimal(row.qty or 0):
            short = True
            less.append(f"{row.item_name}: {amount(got, row.unit)} of {amount(row.qty, row.unit)}")
    if total <= 0:
        raise ValueError("Enter the quantity you received")

    now, who = utcnow(), tps._user_display_name(user)
    tp.arrived_at = tp.arrived_at or now
    if body.truck_number and body.truck_number.strip():
        tp.truck_number = body.truck_number.strip()
    tp.delivery_status = "partial" if short else "staff_verified"
    tp.status = "verification_pending" if short else "verified"
    tp.staff_verified_at, tp.staff_verified_by, tp.staff_verified_by_name = now, user.id, who
    tp.staff_verified_qty = dp.qty(total)
    note = f"Received by {who}: {total:g}"
    if body.notes and body.notes.strip():
        note += f"\n{body.notes.strip()}"
    tp.delivery_notes = f"{(tp.delivery_notes or '').strip()}\n{note}".strip()
    tp.updated_at = now
    await tps._append_lifecycle_event(
        db, business_id=business_id, purchase_id=purchase_id, from_status=stage, to_status=tp.status, actor=user,
        notes="Quantities checked on receipt",
    )

    if short and role not in _RECEIVERS:
        await log_staff_activity_best_effort(
            db, business_id=business_id, user=user, action_type="PURCHASE_VERIFIED",
            details={"purchase_id": str(purchase_id), "human_id": tp.human_id, "staff_verified_qty": str(total),
                     "delivery_status": tp.delivery_status},
        )
        await db.commit()
        tps.bump_trade_read_caches_for_business(business_id)
        from app.services.notification_emitter import PRIORITY_HIGH

        await tps._emit_delivery_notification(
            db, business_id=business_id, tp=tp, kind="delivery_verified", title=f"Short delivery: {tp.human_id}",
            body=f"{who} received less than ordered at {clock()}. {'; '.join(less[:4])}{f' and {len(less) - 4} more' if len(less) > 4 else ''}. Check and confirm.", priority=PRIORITY_HIGH,
            dedupe_key=f"delivery_verified:{purchase_id}", target_roles=["owner", "admin", "manager"],
        )
        return await tps.get_trade_purchase(db, business_id, purchase_id)

    async def settle() -> None:
        for log_id in body.quick_add_ids:
            log = quick.get(log_id)
            if log is None:
                continue
            await apply_stock_movement_with_retry(
                db, business_id=business_id, item_id=log.item_id, user=user, movement_kind="quick_purchase", mode="delta",
                qty=-Decimal(log.qty), reason=f"Quick add replaced by {tp.human_id}", source_type=QUICK_ADD,
                source_id=log.id, idempotency_key=_reverse_key(log.id), metadata={"purchase_id": str(purchase_id)},
            )
        for iid in set(body.counted_included):
            count = counts.get(iid)
            if count is None:
                continue
            moved = (
                await db.execute(
                    select(StockMovement)
                    .where(StockMovement.item_id == iid, StockMovement.created_at >= now)
                    .order_by(StockMovement.created_at)
                )
            ).scalars().all()
            for i, m in enumerate(moved):
                m.metadata_json = {**(m.metadata_json or {}), "booked_at": _utc(m.created_at).isoformat(), "counted_first": True}
                m.created_at = _utc(count.counted_at) - timedelta(milliseconds=len(moved) - i)
            if moved:
                count.system_qty = moved[-1].qty_after
                count.difference_qty = Decimal(count.counted_qty) - Decimal(count.system_qty)

    return await tps.commit_trade_purchase_delivery(db, business_id, purchase_id, user, before_commit=settle)
