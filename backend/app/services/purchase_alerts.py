"""Alerts about bills that the owner wants at once: a bill taken away, or an item bought at a very different price."""

from __future__ import annotations

import logging
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import CatalogItem, TradePurchase, TradePurchaseLine, User
from app.services.notification_emitter import CATEGORY_PURCHASE, PRIORITY_HIGH, tell_leads

logger = logging.getLogger(__name__)
BIG_CHANGE = 0.15


def _who(user: User) -> str:
    return (user.name or user.username or "Someone").strip()


async def bill_removed(db: AsyncSession, business_id: uuid.UUID, user: User, bill: Any, how: str) -> None:
    from app.services.agent_reports import inr
    from app.services.stock_count_alerts import clock

    if str(getattr(bill, "status", "") or "").lower() == "draft":
        return
    try:
        await _tell_staff_it_is_off(db, business_id, bill, how)
        await tell_leads(
            db, business_id=business_id, not_to=user.id, kind="bill_removed", title=f"Bill {how}: {bill.human_id}",
            body=f"{_who(user)} {how} the bill of {getattr(bill, 'supplier_name', None) or 'a supplier'} at {clock()}.", money=f"It was {inr(bill.total_amount)}.",
            priority=PRIORITY_HIGH, category=CATEGORY_PURCHASE, dedupe_key=f"bill_removed:{bill.id}:{how}",
            action_route=f"/purchase/detail/{bill.id}" if how == "cancelled" else "/purchase", triggered_by_user_id=user.id, related_purchase_id=bill.id,
        )
        await db.commit()
    except Exception:  # noqa: BLE001 - the bill is already changed; an alert must not turn that into an error
        logger.warning("bill alert failed", exc_info=True)
        await db.rollback()


async def order_new(db: AsyncSession, business_id: uuid.UUID, user: User, bill: Any) -> None:
    """Staff learn what will come, without prices. The phone rings a minute later, so an undone order is never told."""
    from app.services.agent_reports import amount
    from app.services.notification_emitter import emit_notification, recipient_user_ids_for_business

    if str(getattr(bill, "status", "") or "").lower() == "draft" or str(getattr(bill, "delivery_status", "") or "").lower() == "stock_committed":
        return
    try:
        who = [u for u in await recipient_user_ids_for_business(db, business_id, target_roles=["staff"]) if u != user.id]
        items = [f"{amount(float(x.qty or 0), x.unit)} {x.item_name}" for x in bill.lines]
        await emit_notification(
            db, business_id=business_id, user_ids=who, kind="order_new", title=f"New order: {getattr(bill, 'supplier_name', None) or bill.human_id}",
            body=", ".join(items[:3]) + (f" and {len(items) - 3} more" if len(items) > 3 else "") + ". Check it in when it comes.",
            category=CATEGORY_PURCHASE, dedupe_key=f"order_new:{bill.id}", action_route=f"/purchase/detail/{bill.id}", triggered_by_user_id=user.id, related_purchase_id=bill.id,
        )
        await db.commit()
    except Exception:  # noqa: BLE001 - the bill is saved; an alert must not turn that into an error
        logger.warning("new order alert failed", exc_info=True)
        await db.rollback()


async def _tell_staff_it_is_off(db: AsyncSession, business_id: uuid.UUID, bill: Any, how: str) -> None:
    from app.models.notification import AppNotification as N
    from app.services.notification_emitter import emit_notification

    told = [n for n in (await db.execute(select(N).where(N.business_id == business_id, N.kind == "order_new", N.related_purchase_id == bill.id))).scalars()]
    for n in told:
        if (n.payload or {}).get("held"):
            await db.delete(n)  # nobody heard of it yet
    who = [n.user_id for n in told if not (n.payload or {}).get("held")]
    if who:
        await emit_notification(
            db, business_id=business_id, user_ids=who, kind="order_cancelled", title=f"Order {how}: {getattr(bill, 'supplier_name', None) or bill.human_id}", body="Do not receive these goods.",
            category=CATEGORY_PURCHASE, dedupe_key=f"order_cancelled:{bill.id}", action_route="/purchase",
        )


async def rate_changed(db: AsyncSession, business_id: uuid.UUID, user: User, role: str | None, bill: Any) -> None:
    """Somebody else than the owner bought at 15% more or less than the bill before. Prices go to the owner only."""
    from app.services import agent_actions as A
    from app.services.agent_reports import inr

    if (role or "").lower() == "owner" or str(getattr(bill, "status", "") or "").lower() == "draft":
        return
    try:
        ln, p = TradePurchaseLine, TradePurchase
        odd = []
        for line in bill.lines:
            iid, now = getattr(line, "catalog_item_id", None), float(line.landing_cost or 0)
            if not iid or now <= 0:
                continue
            old = (await db.execute(
                select(ln.landing_cost, ln.unit, ln.kg_per_unit, CatalogItem.default_kg_per_bag).join(p, p.id == ln.trade_purchase_id).join(CatalogItem, CatalogItem.id == ln.catalog_item_id)
                .where(p.business_id == business_id, ln.catalog_item_id == iid, p.id != bill.id, p.status.notin_(("deleted", "cancelled", "draft")), ln.landing_cost > 0)
                .order_by(p.purchase_date.desc(), p.created_at.desc()).limit(1)
            )).first()
            if not old:
                continue
            unit, kg = A._unit_of(line.unit), float(old.default_kg_per_bag or 0)
            was = A.convert_price(float(old.landing_cost), A._unit_of(old.unit), float(old.kg_per_unit or 0) or kg, unit, float(getattr(line, "kg_per_unit", None) or 0) or kg)
            if was and abs(now - was) / was >= BIG_CHANGE:
                odd.append((abs(now - was) / was, f"{line.item_name}: {inr(now)} a {unit}, last time {inr(was)} ({'up' if now > was else 'down'} {round(abs(now - was) / was * 100)}%)"))
        if not odd:
            return
        odd.sort(key=lambda x: -x[0])
        await tell_leads(
            db, business_id=business_id, only_owner=True, not_to=user.id, kind="rate_change", title=f"Price changed a lot: {bill.human_id}",
            body=f"{_who(user)} saved this bill. " + ". ".join(t for _, t in odd[:3]) + (f". And {len(odd) - 3} more" if len(odd) > 3 else "") + ".",
            priority=PRIORITY_HIGH, category=CATEGORY_PURCHASE, dedupe_key=f"rate_change:{bill.id}", action_route=f"/purchase/detail/{bill.id}",
            triggered_by_user_id=user.id, related_purchase_id=bill.id,
        )
        await db.commit()
    except Exception:  # noqa: BLE001
        logger.warning("price alert failed", exc_info=True)
        await db.rollback()
