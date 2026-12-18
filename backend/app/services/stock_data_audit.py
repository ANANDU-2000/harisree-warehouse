"""Read-only data audit for stock (never writes). Used by scripts/stock_data_audit.py and tests.

Findings are for human review; repairs are proposed as SQL text, never executed here.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import CatalogItem, StockMovement, TradePurchase

_NOT_LIVE = ("draft", "deleted", "cancelled")


async def purchases_confirmed_not_committed(
    db: AsyncSession, business_id: uuid.UUID | None = None, *, older_than_days: int = 1
) -> list[dict[str, Any]]:
    cutoff = datetime.now(timezone.utc) - timedelta(days=older_than_days)
    q = select(TradePurchase).where(
        TradePurchase.status.notin_(_NOT_LIVE),
        TradePurchase.delivery_status != "stock_committed",
        TradePurchase.created_at <= cutoff,
    )
    if business_id is not None:
        q = q.where(TradePurchase.business_id == business_id)
    rows = (await db.execute(q.order_by(TradePurchase.created_at))).scalars().all()
    return [
        {
            "purchase_id": str(p.id),
            "business_id": str(p.business_id),
            "human_id": p.human_id,
            "status": p.status,
            "delivery_status": p.delivery_status,
            "purchase_date": p.purchase_date.isoformat() if p.purchase_date else None,
        }
        for p in rows
    ]


async def stock_rows_not_matching_movements(
    db: AsyncSession, business_id: uuid.UUID | None = None
) -> list[dict[str, Any]]:
    """Items that HAVE movements where on-hand differs from the sum of movement deltas."""
    sums = (
        select(StockMovement.item_id.label("item_id"), func.sum(StockMovement.delta_qty).label("moved"))
        .group_by(StockMovement.item_id)
        .subquery()
    )
    q = select(CatalogItem, sums.c.moved).join(sums, sums.c.item_id == CatalogItem.id).where(
        CatalogItem.deleted_at.is_(None)
    )
    if business_id is not None:
        q = q.where(CatalogItem.business_id == business_id)
    out = []
    for item, moved in (await db.execute(q)).all():
        cur = Decimal(item.current_stock or 0)
        mv = Decimal(moved or 0)
        if abs(cur - mv) > Decimal("0.0005"):
            out.append(
                {
                    "item_id": str(item.id),
                    "business_id": str(item.business_id),
                    "name": item.name,
                    "current_stock": float(cur),
                    "sum_of_movements": float(mv),
                    "difference": float(cur - mv),
                }
            )
    return out


def proposed_repair_sql(mismatches: list[dict[str, Any]]) -> list[str]:
    """Human-review SQL only (set on-hand to the movement ledger). Not executed anywhere."""
    return [
        f"-- {m['name']}: on-hand {m['current_stock']} vs ledger {m['sum_of_movements']}\n"
        f"UPDATE catalog_items SET current_stock = {m['sum_of_movements']} WHERE id = '{m['item_id']}';"
        for m in mismatches
    ]
