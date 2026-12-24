"""Notify owners when physical stock count diverges from post-purchase expectation."""

from __future__ import annotations

import uuid
from decimal import Decimal

from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import CatalogItem
from app.models.stock_adjustment import StockAdjustmentLog
from app.services.business_time import business_today
from app.services.notification_emitter import (
    CATEGORY_STAFF,
    CATEGORY_WAREHOUSE,
    PRIORITY_CRITICAL,
    PRIORITY_HIGH,
    tell_leads,
)

_VARIANCE_MIN_UNITS = Decimal("2")
_VARIANCE_MIN_RATIO = Decimal("0.02")


async def _last_purchase_expected_qty(
    db: AsyncSession, business_id: uuid.UUID, item_id: uuid.UUID
) -> Decimal | None:
    m = await _last_purchase_expected_qty_map(db, business_id, {item_id})
    return m.get(item_id)


async def _last_purchase_expected_qty_map(
    db: AsyncSession,
    business_id: uuid.UUID,
    item_ids: set[uuid.UUID],
) -> dict[uuid.UUID, Decimal]:
    """Latest purchase adjustment qty per item (batch — avoids N+1 in audit feeds)."""
    if not item_ids:
        return {}
    r = await db.execute(
        select(
            StockAdjustmentLog.item_id,
            StockAdjustmentLog.new_qty,
            StockAdjustmentLog.updated_at,
        )
        .where(
            StockAdjustmentLog.business_id == business_id,
            StockAdjustmentLog.item_id.in_(item_ids),
            StockAdjustmentLog.adjustment_type == "purchase",
        )
        .order_by(StockAdjustmentLog.item_id, desc(StockAdjustmentLog.updated_at))
    )
    out: dict[uuid.UUID, Decimal] = {}
    for item_id, new_qty, _ in r.all():
        if item_id not in out:
            out[item_id] = Decimal(new_qty)
    return out


def _is_material_variance(expected: Decimal, found: Decimal) -> bool:
    delta = abs(found - expected)
    if delta < _VARIANCE_MIN_UNITS:
        if expected > 0 and (delta / expected) >= _VARIANCE_MIN_RATIO:
            return True
        return False
    return True


async def maybe_notify_stock_variance(
    db: AsyncSession,
    *,
    business_id: uuid.UUID,
    item: CatalogItem,
    adjustment_type: str,
    old_qty: Decimal,
    new_qty: Decimal,
    actor_user_id: uuid.UUID,
    actor_display: str,
) -> bool:
    """System stock was set to what somebody found. Told to the owner, admin and managers, never to staff or to the one who did it."""
    if adjustment_type not in ("verification", "correction", "manual") or not _is_material_variance(old_qty, new_qty):
        return False
    await _tell_system_change(
        db, business_id=business_id, kind="stock_variance", item_id=item.id, item_name=item.name, unit=item.stock_unit or item.default_unit or "",
        old_qty=old_qty, new_qty=new_qty, actor_user_id=actor_user_id, actor_display=actor_display, priority=PRIORITY_CRITICAL, category=CATEGORY_WAREHOUSE,
    )
    return True


async def _tell_system_change(db: AsyncSession, *, business_id, kind, item_id, item_name, unit, old_qty: Decimal, new_qty: Decimal, actor_user_id, actor_display: str, priority: str, category: str) -> None:
    from app.services.agent_reports import amount
    from app.services.stock_count_alerts import clock

    u, delta = (unit or "").strip(), new_qty - old_qty
    how = f"{amount(abs(delta), u)} {'less' if delta < 0 else 'more'}"
    await tell_leads(
        db,
        business_id=business_id,
        kind=kind,
        title=f"System stock {how}: {item_name}",
        body=f"{actor_display} changed System stock from {amount(old_qty, u)} to {amount(new_qty, u)} at {clock()}.",
        priority=priority,
        category=category,
        dedupe_key=f"{kind}:{item_id}:{actor_user_id}:{_fmt(old_qty)}:{_fmt(new_qty)}:{business_today().isoformat()}",
        action_route=f"/catalog/item/{item_id}",
        triggered_by_user_id=actor_user_id,
        not_to=actor_user_id,
        related_item_id=item_id,
        payload={
            "item_id": str(item_id), "item_name": item_name, "expected_qty": float(old_qty), "found_qty": float(new_qty), "variance_delta": float(delta),
            "old_qty": float(old_qty), "new_qty": float(new_qty), "unit": u, "from_user_name": actor_display,
        },
    )


def _fmt(v: Decimal) -> str:
    if v == v.to_integral_value():
        return str(int(v))
    return f"{v:.2f}"


async def maybe_notify_staff_system_stock_edit(
    db: AsyncSession,
    *,
    business_id: uuid.UUID,
    item_id: uuid.UUID,
    item_name: str,
    unit: str,
    old_qty: Decimal,
    new_qty: Decimal,
    actor_user_id: uuid.UUID,
    actor_display: str,
    actor_role: str,
) -> None:
    """Alert owners when floor staff change ledger system stock."""
    role = (actor_role or "").strip().lower()
    if role in ("owner", "admin", "manager", "super_admin"):
        return
    if abs(new_qty - old_qty) < Decimal("0.001"):
        return
    await _tell_system_change(
        db, business_id=business_id, kind="staff_system_stock_edit", item_id=item_id, item_name=item_name, unit=unit, old_qty=old_qty, new_qty=new_qty,
        actor_user_id=actor_user_id, actor_display=actor_display, priority=PRIORITY_HIGH, category=CATEGORY_STAFF,
    )
