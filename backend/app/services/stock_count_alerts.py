"""Owner alert when a shelf count does not look like ordinary sales."""

from __future__ import annotations

import uuid
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import CatalogItem, TradePurchase, TradePurchaseLine
from app.services.business_time import business_today
from app.services.notification_emitter import CATEGORY_WAREHOUSE, PRIORITY_HIGH, emit_notification
from app.services.pending_rules import stale_pending_cutoff
from app.services.stock_in_hand import CountEffect

_MIN_UNITS = Decimal("2")
_TIMES_USUAL = Decimal("3")
_MIN_HISTORY = 3


def _daily(prev: CountEffect, cur: CountEffect) -> Decimal:
    days = max(Decimal(1), Decimal(str((cur.counted_at - prev.counted_at).total_seconds() / 86400)))
    return cur.gap / days


def unusual_drop(effects: list[CountEffect]) -> bool:
    """The last count shows at least three times this item's usual daily sold (needs three earlier counts)."""
    pairs = [(a, b) for a, b in zip(effects, effects[1:]) if not b.first]
    if len(pairs) <= _MIN_HISTORY or effects[-1].first or effects[-1].gap < _MIN_UNITS:
        return False
    usual = [max(Decimal(0), _daily(a, b)) for a, b in pairs[:-1]]
    return _daily(*pairs[-1]) > _TIMES_USUAL * max(sum(usual) / len(usual), Decimal("0.1"))


async def _pending_bill(db: AsyncSession, business_id: uuid.UUID, item_id: uuid.UUID) -> tuple[uuid.UUID, str] | None:
    r = await db.execute(
        select(TradePurchase.id, TradePurchase.human_id)
        .join(TradePurchaseLine, TradePurchaseLine.trade_purchase_id == TradePurchase.id)
        .where(
            TradePurchase.business_id == business_id,
            TradePurchaseLine.catalog_item_id == item_id,
            TradePurchase.delivery_status.notin_(("stock_committed", "cancelled")),
            TradePurchase.status.notin_(("deleted", "cancelled")),
            TradePurchase.purchase_date >= stale_pending_cutoff(),
        )
        .order_by(TradePurchase.purchase_date.desc())
        .limit(1)
    )
    row = r.first()
    return (row[0], row[1] or "a purchase") if row else None


async def notify_odd_count(
    db: AsyncSession,
    *,
    business_id: uuid.UUID,
    item: CatalogItem,
    effects: list[CountEffect],
    counted_by: str,
    actor_id: uuid.UUID,
) -> None:
    if not effects:
        return
    last = effects[-1]
    unit = (item.stock_unit or item.default_unit or "").strip()
    route = f"/catalog/item/{item.id}"
    bill = None
    if last.gap < 0:
        bill = await _pending_bill(db, business_id, item.id)
        title = f"More stock than expected: {item.name}"
        body = f"{counted_by} counted {last.counted:g} {unit}, expected {last.expected:g}."
        if bill:
            body += f" {bill[1]} is not received in the app yet."
            route = f"/purchase/detail/{bill[0]}"
        else:
            body += " Check for goods that came without a bill, or count again."
    elif unusual_drop(effects):
        title = f"Unusual drop: {item.name}"
        body = f"{counted_by} counted {last.counted:g} {unit}, expected {last.expected:g}. This is far more than its usual daily sale."
    else:
        return
    await emit_notification(
        db,
        business_id=business_id,
        kind="count_mismatch",
        title=title,
        body=body,
        priority=PRIORITY_HIGH,
        category=CATEGORY_WAREHOUSE,
        dedupe_key=f"count_mismatch:{item.id}:{business_today().isoformat()}",
        action_route=route,
        triggered_by_user_id=actor_id,
        related_item_id=item.id,
        related_purchase_id=bill[0] if bill else None,
        owner_only=True,
        payload={"item_id": str(item.id), "expected_qty": float(last.expected), "counted_qty": float(last.counted), "unit": unit},
    )
