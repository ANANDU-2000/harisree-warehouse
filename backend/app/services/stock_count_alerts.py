"""Owner alert when a shelf count does not look like ordinary sales."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AppNotification, CatalogItem, TradePurchase, TradePurchaseLine
from app.services.business_time import business_today, business_tz, day_start_utc
from app.services.notification_emitter import CATEGORY_WAREHOUSE, PRIORITY_HIGH, tell_leads
from app.services.pending_rules import stale_pending_cutoff
from app.services.stock_in_hand import CountEffect

_MIN_UNITS = Decimal("2")
_TIMES_USUAL = Decimal("3")
_MIN_HISTORY = 3
_BIG_SHARE = Decimal("0.3")  # of what was there, for an item with too few counts to know its usual sale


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


def lost_today(effects: list[CountEffect]) -> Decimal:
    """Sold or missing by all of today's counts of one item. The very first count is left out: it covers months."""
    start = day_start_utc(business_today())
    return sum((max(Decimal(0), e.gap) for e in effects if not e.first and _aware(e.counted_at) >= start), Decimal(0))


def serious_loss(effects: list[CountEffect]) -> bool:
    """Tell the owner at once. A normal day's sale is not: sales are not entered here, so every count shows some."""
    if unusual_drop(effects):
        return True
    lost = lost_today(effects)
    known = sum(1 for e in effects if not e.first) > _MIN_HISTORY
    start = next((e.expected for e in effects if not e.first and _aware(e.counted_at) >= day_start_utc(business_today())), Decimal(0))
    return not known and lost >= _MIN_UNITS and start > 0 and lost / start >= _BIG_SHARE


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def clock(d: datetime | None = None) -> str:
    t = _aware(d or datetime.now(timezone.utc)).astimezone(business_tz())
    return f"{t:%I:%M %p}".lstrip("0").lower()


async def unit_cost(db: AsyncSession, item: CatalogItem, unit: str) -> float | None:
    """What one stock unit cost on the last bill, or None when that is not known for sure."""
    from app.services import agent_actions as A
    from app.services.trade_purchase_service import last_purchase_defaults

    try:
        last = await last_purchase_defaults(db, item.business_id, catalog_item_id=item.id, supplier_id=None)
    except Exception:  # noqa: BLE001 - money is an extra line, never a reason to lose the alert
        return None
    if last.get("source") in (None, "none") or last.get("purchase_rate") in (None, ""):
        return None
    kg = float(item.default_kg_per_bag or 0)
    return A.convert_price(float(last["purchase_rate"]), A._unit_of(last.get("unit")), float(last.get("kg_per_unit") or 0) or kg, A._unit_of(unit), kg)


async def notify_odd_count(
    db: AsyncSession,
    *,
    business_id: uuid.UUID,
    item: CatalogItem,
    effects: list[CountEffect],
    counted_by: str,
    actor_id: uuid.UUID,
) -> None:
    from app.services.agent_reports import amount, inr

    if not effects:
        return
    last = effects[-1]
    unit = (item.stock_unit or item.default_unit or "").strip()
    route = f"/catalog/item/{item.id}"
    at = clock(last.counted_at)
    key = f"count_mismatch:{item.id}:{business_today().isoformat()}"
    bill, money, size = None, "", None
    said = f"{counted_by} counted {amount(last.counted, unit)} at {at}. The app expected {amount(last.expected, unit)}."
    if last.gap < 0:
        bill = await _pending_bill(db, business_id, item.id)
        title = f"{amount(-last.gap, unit)} more than expected: {item.name}"
        say = {"en": f"{item.name}: {amount(-last.gap, unit)} more than expected.", "ml": f"{item.name}: പ്രതീക്ഷിച്ചതിലും {amount(-last.gap, unit)} കൂടുതൽ."}
        body = said
        if bill:
            body += f" {bill[1]} is not received in the app yet."
            route = f"/purchase/detail/{bill[0]}"
        else:
            body += " Check for goods that came without a bill, or count again."
        key += ":more"
    else:
        lost = lost_today(effects)
        told = (await db.execute(select(AppNotification.id).where(AppNotification.business_id == business_id, AppNotification.dedupe_key == key).limit(1))).first()
        if not (serious_loss(effects) or (told and last.gap > 0)):
            return
        size = float(max(lost, last.gap))
        title = f"{amount(size, unit)} sold or missing: {item.name}"
        say = {"en": f"{item.name}: {amount(size, unit)} sold or missing today.", "ml": f"{item.name}: ഇന്ന് {amount(size, unit)} വിറ്റതോ കാണാതായതോ ആണ്."}
        body = said + (f" {amount(size, unit)} sold or missing today in all." if size > float(last.gap) + 0.0005 else "")
        body += " This is far more than its usual daily sale." if unusual_drop(effects) else ""
        if rate := await unit_cost(db, item, unit):
            money = f"About {inr(rate * size)} at the last purchase rate."
    await tell_leads(
        db,
        business_id=business_id,
        body=body,
        money=money,
        kind="count_mismatch",
        title=title,
        priority=PRIORITY_HIGH,
        category=CATEGORY_WAREHOUSE,
        dedupe_key=key,
        action_route=route,
        triggered_by_user_id=actor_id,
        related_item_id=item.id,
        related_purchase_id=bill[0] if bill else None,
        size=size,
        say=say,
        payload={"item_id": str(item.id), "expected_qty": float(last.expected), "counted_qty": float(last.counted), "unit": unit},
    )
