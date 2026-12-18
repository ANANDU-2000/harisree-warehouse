"""Bundled owner-home operational counts (single DB round-trip group for home-overview)."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.membership import Membership
from app.models.notification import AppNotification
from app.routers.stock import (
    fetch_low_stock_top_rows,
    stock_alerts_summary,
    warehouse_alerts_from_stock,
)
from app.services import trade_purchase_service as tps


def _stock_status_counts_from_alerts(stock) -> dict[str, int]:
    # One definition: same 'active out' number the Stock screen shows. Never fall back
    # to the raw cur<=0 count, which counts every never-stocked catalog entry as out.
    out_count = int(stock.active_out_of_stock or 0)
    return {
        "all": int(stock.total_items or 0),
        "low": int(stock.low_stock or 0),
        "critical": int(stock.critical_stock or 0),
        "out": out_count,
        "not_counted": int(getattr(stock, "not_counted", 0) or 0),
        "missing_code": int(stock.missing_item_code or 0),
        "missing_barcode": int(stock.missing_barcode or 0),
    }


async def _unread_notification_count(
    db: AsyncSession,
    business_id: uuid.UUID,
    user_id: uuid.UUID,
    *,
    user_role: str,
) -> int:
    # Match notifications list / unread-count role visibility (target_roles).
    from app.routers.notifications import _role_visibility_sql

    unread_r = await db.execute(
        select(func.count())
        .select_from(AppNotification)
        .where(
            AppNotification.business_id == business_id,
            AppNotification.user_id == user_id,
            AppNotification.read_at.is_(None),
            _role_visibility_sql(user_role),
        )
    )
    return int(unread_r.scalar_one() or 0)


async def build_home_operational_bundle(
    db: AsyncSession,
    business_id: uuid.UUID,
    membership: Membership,
) -> dict[str, Any]:
    """Stock chips, warehouse alerts, delivery pipeline, and notification unread for Home.

    Sequential awaits on the shared AsyncSession — concurrent asyncio.gather on one
    session raises InvalidRequestError (isce) and 500s home-overview shell_bundle.

    Also embeds ``recent_trade_purchases`` (compact, no lines) so Home activity
    feed can reuse the shell_bundle payload instead of a second list GET.
    """
    stock = await stock_alerts_summary(
        business_id=business_id,
        db=db,
        _m=membership,
    )
    pipeline = await tps.get_trade_purchase_delivery_pipeline(db, business_id)
    unread = await _unread_notification_count(
        db,
        business_id,
        membership.user_id,
        user_role=(membership.role or "").strip().lower(),
    )
    low_top = await fetch_low_stock_top_rows(db, business_id, limit=3)
    warehouse = await warehouse_alerts_from_stock(db, business_id, stock)
    recent_rows = await tps.list_trade_purchases(
        db,
        business_id,
        limit=15,
        offset=0,
        status_filter="all",
        include_lines=False,
    )
    recent = [r.model_dump(mode="json") for r in recent_rows]
    return {
        "stock_status_counts": _stock_status_counts_from_alerts(stock),
        "warehouse_alerts": warehouse.model_dump(),
        "delivery_pipeline": pipeline.model_dump(mode="json"),
        "notifications_unread": unread,
        "low_stock_top": low_top,
        "recent_trade_purchases": recent,
    }
