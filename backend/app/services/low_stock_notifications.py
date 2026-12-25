"""Hourly-ish job: insert in-app notifications for catalog items below reorder level."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import CatalogItem, Membership
from app.services.low_stock_priority import compute_low_stock_priority
from app.services.stock_in_hand import in_hand_expr
from app.services.notification_emitter import (
    CATEGORY_WAREHOUSE,
    PRIORITY_HIGH,
    PRIORITY_CRITICAL,
    emit_notification,
)

logger = logging.getLogger(__name__)


def _low_stock_message(name: str, unit: str, cur: float, reorder: float) -> tuple[str, str]:
    left = max(0.0, cur)
    title = f"Out of stock: {name}" if left <= 0 else f"Low stock: {name}"
    if reorder <= 0:
        return title, "Nothing is left on the shelf."
    return title, f"{left:g} {unit} left. Reorder level {reorder:g}. Order {max(0.0, reorder - left):g} {unit} or more."


async def notify_if_low(db: AsyncSession, *, business_id: uuid.UUID, item: CatalogItem, in_hand: float, had: float = 0) -> int:
    """Tell everyone at once when a count takes an item below its reorder level (once per item per day, shared with the scan).
    ``had`` = what was there before: an item without a reorder level is told when it is finished."""
    reorder, finished = float(item.reorder_level or 0), in_hand <= 0
    if not (in_hand < reorder if reorder > 0 else finished and had > 0):
        return 0
    title, body = _low_stock_message(item.name, (item.stock_unit or item.default_unit or "units").strip(), in_hand, reorder)
    members = await db.execute(select(Membership.user_id).where(Membership.business_id == business_id))
    return await emit_notification(
        db,
        business_id=business_id,
        user_ids=[r[0] for r in members.all()],
        kind="low_stock",
        title=title,
        body=body,
        priority=PRIORITY_HIGH,
        category=CATEGORY_WAREHOUSE,
        dedupe_key=f"low_stock:{item.id}:{datetime.now(timezone.utc):%Y-%m-%d}",
        action_route=f"/catalog/item/{item.id}",
        related_item_id=item.id,
        payload={"item_id": str(item.id), "in_hand": max(0.0, in_hand), "reorder_level": reorder},
        push=finished,  # all gone is told at once; low comes in the evening summary
        say={"en": f"{item.name} is finished.", "ml": f"{item.name} തീർന്നു."} if finished else None,
    )


async def run_low_stock_notification_scan(db: AsyncSession) -> int:
    """Create deduped low-stock notifications for all members of affected businesses."""
    from app.routers.stock import _fetch_low_stock_candidates  # the stock router imports this module

    now = datetime.now(timezone.utc)
    day = now.strftime("%Y-%m-%d")

    q = await db.execute(
        select(
            CatalogItem.id,
            CatalogItem.business_id,
            CatalogItem.name,
            in_hand_expr(),
            CatalogItem.reorder_level,
            CatalogItem.stock_unit,
            CatalogItem.default_unit,
        ).where(
            CatalogItem.deleted_at.is_(None),
            CatalogItem.archived_at.is_(None),
            CatalogItem.reorder_level.isnot(None),
            CatalogItem.reorder_level > 0,
            in_hand_expr() < CatalogItem.reorder_level,
        )
    )
    low_rows = q.all()
    if not low_rows:
        return 0

    # Batch membership queries by business_id (many low-stock items share the same business).
    business_ids = {row[1] for row in low_rows}
    membership_map: dict[uuid.UUID, list[uuid.UUID]] = {}
    for bid in business_ids:
        mems = await db.execute(
            select(Membership.user_id).where(Membership.business_id == bid)
        )
        membership_map[bid] = [row[0] for row in mems.all()]

    inserted = 0
    for item_id, business_id, name, cur, reorder, stock_unit, default_unit in low_rows:
        user_ids = membership_map.get(business_id, [])
        unit = (stock_unit or default_unit or "units").strip()
        title, body = _low_stock_message(name, unit, float(cur or 0), float(reorder or 0))
        n = await emit_notification(
            db,
            business_id=business_id,
            user_ids=user_ids,
            kind="low_stock",
            title=title,
            body=body,
            priority=PRIORITY_HIGH,
            category=CATEGORY_WAREHOUSE,
            dedupe_key=f"low_stock:{item_id}:{day}",
            action_route=f"/catalog/item/{item_id}",
            related_item_id=item_id,
            payload={
                "item_id": str(item_id),
                "in_hand": max(0.0, float(cur or 0)),
                "reorder_level": float(reorder) if reorder is not None else None,
            },
            push=False,
        )
        inserted += n

    if inserted:
        await db.commit()

    # P1: mismatch + delayed deep-link notifications for owners.
    mismatch_inserted = 0
    business_ids = {row[1] for row in low_rows}
    for business_id in business_ids:
        mem_rows = await db.execute(
            select(Membership).where(Membership.business_id == business_id).limit(20)
        )
        mems = mem_rows.scalars().all()
        if not mems:
            continue

        membership = next(
            (
                mm
                for mm in mems
                if (mm.role or "").lower() in ("owner", "admin", "manager")
            ),
            mems[0],
        )

        _, merged = await _fetch_low_stock_candidates(
            business_id=business_id,
            db=db,
            membership=membership,
            q="",
            category="",
            subcategory="",
            status="shortage",  # type: ignore[arg-type]
            period_start=None,
            period_end=None,
            fetch_per_page=120,
            max_pages=6,
        )

        for it in merged.values():
            pr = compute_low_stock_priority(it)
            if pr.mismatch_flag:
                diff = getattr(it, "physical_stock_difference_qty", None)
                diff_f = float(diff) if diff is not None else 0.0
                mismatch_inserted += await emit_notification(
                    db,
                    business_id=business_id,
                    kind="stock_mismatch",
                    title=f"Stock mismatch: {getattr(it, 'name', '')}",
                    body=f"Counted {diff_f:g} more than System. Check for a purchase that was not received in the app.",
                    priority=PRIORITY_CRITICAL,
                    category=CATEGORY_WAREHOUSE,
                    dedupe_key=f"stock_mismatch:{it.id}:{day}",
                    action_route="/stock/low-stock?filter=disputed",
                    push=False,  # the count that caused it was told at once
                    related_item_id=it.id,
                    owner_only=True,
                )

            if pr.delayed_flag:
                pending_days = getattr(it, "pending_order_days", None) or 0
                supplier_name = (getattr(it, "supplier_name", None) or "").strip()
                mismatch_inserted += await emit_notification(
                    db,
                    business_id=business_id,
                    kind="supplier_delayed",
                    title=f"Late: {getattr(it, 'name', '')}",
                    body=f"Ordered {pending_days} days ago" + (f" from {supplier_name}" if supplier_name else "") + ", not received yet.",
                    priority=PRIORITY_HIGH,
                    category=CATEGORY_WAREHOUSE,
                    dedupe_key=f"supplier_delayed:{it.id}:{day}",
                    action_route="/stock/low-stock?filter=delayed",
                    push=False,  # comes in the morning message
                    related_item_id=it.id,
                    owner_only=True,
                )

    if mismatch_inserted:
        await db.commit()

    return inserted + mismatch_inserted
