"""Owner command-center aggregate (single payload, short in-process TTL cache)."""

from __future__ import annotations

import time
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.business_time import business_today
from app.models import CatalogItem
from app.models.owner_ops import AiUsageLog, BackupLog, WhatsAppDeliveryLog
from app.models.purchase_damage_report import PurchaseDamageReport
from app.models.trade_purchase import TradePurchase, TradePurchaseLine
from app.services import staff_tasks as st
from app.read_cache_generation import trade_read_cache_generation
from app.services import trade_query as tq
from app.services.stock_inventory import compute_stock_alerts_summary

# Keyed by (business, write generation): any stock/purchase/catalog write bumps the generation, so a
# cached payload from before the write is never served (the old per-business key kept it for 45 s).
_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_CACHE_TTL_SEC = 45.0


async def build_owner_dashboard(
    db: AsyncSession, business_id: uuid.UUID, *, bypass_cache: bool = False
) -> dict[str, Any]:
    key = f"{business_id}:{trade_read_cache_generation(business_id)}"
    now = time.monotonic()
    if not bypass_cache:
        hit = _CACHE.get(key)
        if hit and now - hit[0] < _CACHE_TTL_SEC:
            return hit[1]

    today = business_today()
    week_ago = today - timedelta(days=6)
    day_start = datetime.now(timezone.utc).replace(
        hour=0, minute=0, second=0, microsecond=0
    )

    staff = await st.performance_summary(db, business_id)

    # Same definition as the Stock page chips and Home: one scan, not a second raw cur<=0 count
    # (which counted every never-stocked catalog entry as "out").
    stock_alerts = await compute_stock_alerts_summary(db, business_id)
    low = int(stock_alerts.low_stock or 0) + int(stock_alerts.critical_stock or 0)
    out_of = int(stock_alerts.active_out_of_stock or 0)

    # DUP-B-002: line spend SSOT (same as reports) — not header total_landing_subtotal.
    spend_week = (
        await db.execute(
            select(func.coalesce(func.sum(tq.trade_line_amount_expr()), 0))
            .select_from(TradePurchaseLine)
            .join(
                TradePurchase,
                TradePurchase.id == TradePurchaseLine.trade_purchase_id,
            )
            .where(
                TradePurchase.business_id == business_id,
                tq.trade_purchase_status_in_reports(),
                TradePurchase.purchase_date >= week_ago,
                TradePurchase.purchase_date <= today,
            )
        )
    ).scalar() or 0

    damage_pending = (
        await db.execute(
            select(func.count())
            .select_from(PurchaseDamageReport)
            .where(
                PurchaseDamageReport.business_id == business_id,
                PurchaseDamageReport.status == "pending",
            )
        )
    ).scalar() or 0

    last_backup = (
        await db.execute(
            select(BackupLog)
            .where(BackupLog.business_id == business_id)
            .order_by(BackupLog.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    ai_today = (
        await db.execute(
            select(func.count())
            .select_from(AiUsageLog)
            .where(
                AiUsageLog.business_id == business_id,
                AiUsageLog.created_at >= day_start,
            )
        )
    ).scalar() or 0

    wa_pending = (
        await db.execute(
            select(func.count())
            .select_from(WhatsAppDeliveryLog)
            .where(
                WhatsAppDeliveryLog.business_id == business_id,
                WhatsAppDeliveryLog.status.in_(("pending_manual", "failed")),
            )
        )
    ).scalar() or 0

    exceptions: list[dict[str, Any]] = []
    if int(out_of) > 0:
        exceptions.append(
            {"kind": "out_of_stock", "message": f"{int(out_of)} items at zero stock"}
        )
    if int(low) > 0:
        exceptions.append(
            {"kind": "low_stock", "message": f"{int(low)} items at/below reorder"}
        )
    if int(damage_pending) > 0:
        exceptions.append(
            {
                "kind": "damage_pending",
                "message": f"{int(damage_pending)} damage reports awaiting review",
            }
        )
    if last_backup is None:
        exceptions.append(
            {"kind": "backup", "message": "No server backup logged yet"}
        )
    elif last_backup.status == "fail":
        exceptions.append(
            {
                "kind": "backup_failed",
                "message": last_backup.error_message or "Last backup failed",
            }
        )

    pending_tasks = sum(int(s.get("pending") or 0) for s in staff)
    if pending_tasks > 0:
        exceptions.append(
            {
                "kind": "staff_pending",
                "message": f"{pending_tasks} staff tasks still open",
            }
        )
    if int(wa_pending) > 0:
        exceptions.append(
            {
                "kind": "whatsapp_delivery",
                "message": f"{int(wa_pending)} WhatsApp PO deliveries need attention",
            }
        )

    payload = {
        "as_of": today.isoformat(),
        "exceptions": exceptions,
        "staff_performance": staff,
        "stock": {
            "low_count": int(low),
            "out_count": int(out_of),
        },
        "damage": {"pending_count": int(damage_pending)},
        "comparison": {
            "spend_last_7_days": float(spend_week),
        },
        "backup": {
            "last_status": last_backup.status if last_backup else None,
            "last_at": last_backup.created_at.isoformat() if last_backup else None,
            "last_size_bytes": last_backup.size_bytes if last_backup else None,
        },
        "ai_usage": {
            "requests_today": int(ai_today),
        },
        "whatsapp": {
            "needs_attention": int(wa_pending),
        },
        "cache_ttl_sec": int(_CACHE_TTL_SEC),
    }
    for stale in [k for k in _CACHE if k.startswith(f"{business_id}:") and k != key]:
        del _CACHE[stale]
    _CACHE[key] = (now, payload)
    return payload
