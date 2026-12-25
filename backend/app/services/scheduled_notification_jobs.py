"""Scheduled in-app notifications: idle deliveries, evening physical-count reminder."""

from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.business_time import business_today
from app.models import Business, TradePurchase
from app.services.notification_emitter import (
    CATEGORY_PURCHASE,
    CATEGORY_WAREHOUSE,
    PRIORITY_HIGH,
    PRIORITY_MEDIUM,
    emit_notification,
)

logger = logging.getLogger(__name__)

_IDLE_STATUSES = frozenset({"dispatched", "in_transit"})


async def run_idle_delivery_notification_scan(db: AsyncSession) -> int:
    """Notify owners when a purchase stays dispatched/in_transit ≥2 hours."""
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(hours=2)
    day = now.strftime("%Y-%m-%d")

    rows = (
        await db.execute(
            select(TradePurchase).where(
                TradePurchase.delivery_status.in_(tuple(_IDLE_STATUSES)),
                TradePurchase.dispatched_at.isnot(None),
                TradePurchase.dispatched_at <= cutoff,
                TradePurchase.status.notin_(("deleted", "cancelled", "draft")),
            )
        )
    ).scalars().all()
    if not rows:
        return 0

    inserted = 0
    for tp in rows:
        hid = tp.human_id or str(tp.id)[:8]
        n = await emit_notification(
            db,
            business_id=tp.business_id,
            kind="delivery_idle",
            title=f"On the way, not here yet: {hid}",
            body="Sent 2 hours ago or more. Call the driver, or mark it arrived.",
            push=False,
            priority=PRIORITY_HIGH,
            category=CATEGORY_PURCHASE,
            dedupe_key=f"delivery_idle:{tp.id}:{day}",
            action_route=f"/purchase/detail/{tp.id}",
            related_purchase_id=tp.id,
            owner_only=True,
            payload={"purchase_id": str(tp.id), "delivery_status": tp.delivery_status},
        )
        inserted += n

    if inserted:
        await db.commit()
    return inserted


async def run_due_soon_payment_scan(db: AsyncSession, *, within_days: int = 3) -> int:
    """Notify owners for unpaid trade purchases due within ``within_days``."""
    today = business_today()
    win = today + timedelta(days=within_days)
    day = today.isoformat()

    rows = (
        await db.execute(
            select(TradePurchase).where(
                TradePurchase.paid_at.is_(None),
                TradePurchase.due_date.isnot(None),
                TradePurchase.due_date >= today,
                TradePurchase.due_date <= win,
                TradePurchase.status.notin_(("deleted", "cancelled", "draft")),
            )
        )
    ).scalars().all()
    if not rows:
        return 0

    inserted = 0
    for tp in rows:
        hid = tp.human_id or str(tp.id)[:8]
        due = tp.due_date.isoformat() if tp.due_date else ""
        n = await emit_notification(
            db,
            business_id=tp.business_id,
            kind="payment_due_soon",
            title=f"Payment due soon: {hid}",
            body=f"Due on {tp.due_date:%d %b}. Pay it, or mark it paid.",
            push=False,  # comes in the morning message
            priority=PRIORITY_HIGH,
            category=CATEGORY_PURCHASE,
            dedupe_key=f"payment_due_soon:{tp.id}:{day}",
            action_route=f"/purchase/detail/{tp.id}",
            related_purchase_id=tp.id,
            owner_only=True,
            payload={
                "purchase_id": str(tp.id),
                "due_date": due,
                "amount": float(tp.total_amount or 0),
            },
        )
        inserted += n

    if inserted:
        await db.commit()
    return inserted


LATE_GOODS_DAYS = 7
LATE_PAY_DAYS = 30


async def late_now(db: AsyncSession, business_id, today: date) -> tuple[str, str]:
    """(goods ordered a week ago or more and not received, payments late or due today). Older than a month is a clean-up, not news."""
    from app.models.contacts import Supplier
    from app.services.agent_reports import inr
    from app.services.pending_rules import stale_pending_cutoff

    T = TradePurchase
    base = select(T, Supplier.name).join(Supplier, Supplier.id == T.supplier_id, isouter=True).where(T.business_id == business_id, T.status.notin_(("deleted", "cancelled", "draft")))
    goods = (await db.execute(base.where(T.delivery_status.notin_(("stock_committed", "cancelled")), T.purchase_date <= today - timedelta(days=LATE_GOODS_DAYS), T.purchase_date >= stale_pending_cutoff(today)).order_by(T.purchase_date))).all()
    pay = [(p, n) for p, n in (await db.execute(base.where(T.paid_at.is_(None), T.due_date.isnot(None), T.due_date <= today, T.due_date >= today - timedelta(days=LATE_PAY_DAYS)).order_by(T.due_date))).all() if (p.total_amount or 0) > (p.paid_amount or 0)]
    a = b = ""
    if goods:
        p, name = goods[0]
        a = f"{len(goods)} {'order is' if len(goods) == 1 else 'orders are'} late. Oldest: {name or p.human_id}, ordered {(today - p.purchase_date).days} days ago."
    if pay:
        p, name = pay[0]
        days = (today - p.due_date).days
        b = f"{len(pay)} {'payment is' if len(pay) == 1 else 'payments are'} due, {inr(sum(float(x.total_amount or 0) - float(x.paid_amount or 0) for x, _n in pay))}. First: {name or p.human_id}, {'today' if not days else f'{days} days late' if days > 1 else '1 day late'}."
    return a, b


async def _not_moving(db: AsyncSession, business_id) -> list[str]:
    """Items with stock that nobody bought or used for 60 days, the biggest stock first."""
    from app.routers.operations import operational_reports_summary

    dead = (await operational_reports_summary(business_id, db, None, stale_days=60))["dead_stock"]
    return [x["name"] for x in sorted(dead, key=lambda x: -x["current_stock"])]


async def run_evening_summary(db: AsyncSession) -> int:
    """One message in the evening for the owner, admin and managers: everything that was not serious enough to tell at once."""
    import logging

    from app.services.business_time import business_today
    from app.services.day_summary import day_facts, words
    from app.services.notification_emitter import tell_leads

    today, sent = business_today(), 0
    for (business_id,) in (await db.execute(select(Business.id))).all():
        try:
            facts = await day_facts(db, business_id, today, today)
            if not facts["any_stock"]:
                continue
            body, money = words(facts)
            if today.weekday() == 0 and (still := await _not_moving(db, business_id)):  # once a week: it does not change from day to day
                body += f"\nNot moving for 60 days: {len(still)} {'item' if len(still) == 1 else 'items'}, most stock: {', '.join(still[:3])}."
            sent += await tell_leads(
                db, business_id=business_id, kind="evening_summary", title="Today in the warehouse", body=body, money=money, priority=PRIORITY_MEDIUM,
                category=CATEGORY_WAREHOUSE, dedupe_key=f"evening_summary:{business_id}:{today.isoformat()}", action_route="/home/activity",
            )
            await db.commit()
        except Exception as e:  # noqa: BLE001 - one business must not stop the others
            logging.getLogger(__name__).warning("evening summary failed for %s: %s", business_id, e)
            await db.rollback()
    return sent


async def run_daily_summary(db: AsyncSession, *, today: date | None = None) -> int:
    """One message in the morning for the owner, admin and managers: yesterday's purchases, goods that are late, and for the owner the money.

    Skipped for a business with nothing to report. Deduped per business per day, so a
    restart or a second run never sends it twice.
    """
    from zoneinfo import ZoneInfo

    from sqlalchemy import and_, func

    from app.models import TradePurchaseLine
    from app.services import trade_purchase_service as tps
    from app.services import trade_query as tq
    from app.services.agent_reports import inr
    from app.services.notification_emitter import tell_leads

    today = today or datetime.now(ZoneInfo("Asia/Kolkata")).date()
    yesterday = today - timedelta(days=1)
    amt = tq.trade_line_amount_expr()
    biz_ids = [r[0] for r in (await db.execute(select(Business.id))).all()]
    inserted = 0
    for business_id in biz_ids:
        m = (
            await db.execute(
                select(
                    func.count(func.distinct(TradePurchase.id)).label("deals"),
                    func.coalesce(func.sum(amt), 0.0).label("total"),
                )
                .select_from(TradePurchaseLine)
                .join(TradePurchase, TradePurchase.id == TradePurchaseLine.trade_purchase_id)
                .where(
                    and_(
                        TradePurchase.business_id == business_id,
                        tq.trade_purchase_status_in_reports(),
                        TradePurchase.purchase_date == yesterday,
                    )
                )
            )
        ).mappings().one()
        deals = int(m["deals"] or 0)
        pipeline = await tps.get_trade_purchase_delivery_pipeline(db, business_id)
        pending = int(pipeline.pending or 0)
        late, owed = await late_now(db, business_id, today)
        if deals == 0 and pending == 0 and not owed:
            continue
        parts = []
        if deals:
            parts.append(f"{deals} purchase{'s' if deals != 1 else ''} yesterday")
        else:
            parts.append("No purchases yesterday")
        if pending:
            parts.append(f"{pending} order{'s' if pending != 1 else ''} not received yet")
        money = [f"Bought yesterday: {inr(m['total'])}."] if deals else []
        inserted += await tell_leads(
            db,
            business_id=business_id,
            kind="daily_summary",
            title="Good morning: what waits today" if late or owed else "Yesterday at a glance",
            body="\n".join(x for x in (". ".join(parts) + ".", late) if x),
            money="\n" + "\n".join(money + ([owed] if owed else [])) if money or owed else "",
            priority=PRIORITY_MEDIUM,
            category=CATEGORY_PURCHASE,
            dedupe_key=f"daily_summary:{business_id}:{today.isoformat()}",
            action_route="/purchase" if late or owed else "/home",
        )
    if inserted:
        await db.commit()
    return inserted


async def run_periodic_ai_report(db: AsyncSession, period: str, *, today: date | None = None) -> int:
    """Owner-only weekly / monthly report as a notification (the full text is on /reports/ai).

    Deduped per business per period, so a restart or a second worker never sends it twice.
    """
    from zoneinfo import ZoneInfo

    from app.models import Membership
    from app.services import ai_reports

    today = today or datetime.now(ZoneInfo("Asia/Kolkata")).date()
    d_from, _d_to, _label = ai_reports.period_range(period, today)
    kind = f"{period}ly_report"
    biz_ids = [r[0] for r in (await db.execute(select(Business.id))).all()]
    inserted = 0
    for business_id in biz_ids:
        try:
            mem = (
                await db.execute(
                    select(Membership).where(Membership.business_id == business_id, Membership.role.in_(("owner", "admin")))
                )
            ).scalars().first()
            report = await ai_reports.build_report(db, business_id, period, today, mem)
            if report["facts"]["purchases"]["deals"] == 0 and not report["facts"]["low_stock"]["count"]:
                continue
            inserted += await emit_notification(
                db,
                business_id=business_id,
                kind=kind,
                title=report["headline"],
                body=report["summary"],
                priority=PRIORITY_MEDIUM,
                category=CATEGORY_PURCHASE,
                dedupe_key=f"{kind}:{business_id}:{d_from.isoformat()}",
                action_route=f"/reports/ai?period={period}",
                owner_only=True,
                payload={"ai_written": report["ai_written"]},
            )
        except Exception as e:  # noqa: BLE001 - one business must not stop the others
            import logging

            logging.getLogger(__name__).warning("%s report failed for %s: %s", period, business_id, e)
            await db.rollback()
    if inserted:
        await db.commit()
    return inserted
