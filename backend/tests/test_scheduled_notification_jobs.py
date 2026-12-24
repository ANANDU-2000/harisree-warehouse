"""Scheduled notification scans (evening physical reminder dedupe)."""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi.testclient import TestClient

from app.database import async_session_factory
from app.main import app
from app.models import TradePurchase
from app.services.scheduled_notification_jobs import (
    run_due_soon_payment_scan,
    run_evening_summary,
    run_idle_delivery_notification_scan,
)

client = TestClient(app)


def _register_and_business():
    u = uuid.uuid4().hex[:10]
    email = f"sched{u}@test.hexa.local"
    r = client.post(
        "/v1/auth/register",
        json={"username": f"u{u}", "email": email, "password": "testpass12"},
    )
    assert r.status_code == 200, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    bid = client.get("/v1/me/businesses", headers=h).json()[0]["id"]
    return h, bid, u


def test_evening_summary_needs_stock():
    """A shop that has not started with stock gets no evening message."""
    h, bid, _ = _register_and_business()

    async def _run():
        async with async_session_factory() as db:
            await run_evening_summary(db)

    asyncio.run(_run())
    assert not [n for n in client.get(f"/v1/businesses/{bid}/notifications", headers=h).json() if n["kind"] == "evening_summary"]


def test_idle_delivery_scan_skips_cancelled_purchases():
    h, bid, u = _register_and_business()
    prof = client.get("/v1/me/profile", headers=h)
    uid = uuid.UUID(prof.json()["id"])
    business_uuid = uuid.UUID(bid)
    s = client.post(
        f"/v1/businesses/{bid}/suppliers",
        headers=h,
        json={"name": "Idle Sup", "phone": "9000000088"},
    )
    assert s.status_code == 201, s.text
    sid = uuid.UUID(s.json()["id"])

    async def _seed() -> None:
        async with async_session_factory() as session:
            session.add(
                TradePurchase(
                    business_id=business_uuid,
                    user_id=uid,
                    human_id=f"PUR-IDLE-{u}",
                    purchase_date=datetime.now(timezone.utc).date(),
                    supplier_id=sid,
                    total_amount=Decimal("100.00"),
                    status="cancelled",
                    delivery_status="dispatched",
                    dispatched_at=datetime.now(timezone.utc) - timedelta(hours=5),
                )
            )
            await session.commit()

    asyncio.run(_seed())

    async def _scan() -> int:
        async with async_session_factory() as db:
            return await run_idle_delivery_notification_scan(db)

    assert asyncio.run(_scan()) == 0


def test_due_soon_payment_scan_notifies_and_skips_cancelled():
    h, bid, u = _register_and_business()
    prof = client.get("/v1/me/profile", headers=h)
    uid = uuid.UUID(prof.json()["id"])
    business_uuid = uuid.UUID(bid)
    s = client.post(
        f"/v1/businesses/{bid}/suppliers",
        headers=h,
        json={"name": "Due Sup", "phone": "9000000077"},
    )
    assert s.status_code == 201, s.text
    sid = uuid.UUID(s.json()["id"])
    today = datetime.now(timezone.utc).date()

    async def _seed() -> None:
        async with async_session_factory() as session:
            session.add(
                TradePurchase(
                    business_id=business_uuid,
                    user_id=uid,
                    human_id=f"PUR-DUE-{u}",
                    purchase_date=today,
                    supplier_id=sid,
                    total_amount=Decimal("250.00"),
                    status="confirmed",
                    due_date=today + timedelta(days=1),
                    paid_at=None,
                )
            )
            session.add(
                TradePurchase(
                    business_id=business_uuid,
                    user_id=uid,
                    human_id=f"PUR-CXL-{u}",
                    purchase_date=today,
                    supplier_id=sid,
                    total_amount=Decimal("99.00"),
                    status="cancelled",
                    due_date=today + timedelta(days=1),
                    paid_at=None,
                )
            )
            await session.commit()

    asyncio.run(_seed())

    async def _scan() -> tuple[int, int]:
        async with async_session_factory() as db:
            n1 = await run_due_soon_payment_scan(db)
            n2 = await run_due_soon_payment_scan(db)
            return n1, n2

    n1, n2 = asyncio.run(_scan())
    assert n1 >= 1
    assert n2 == 0


def test_daily_summary_reports_yesterday_once_and_is_owner_only():
    from datetime import date

    from sqlalchemy import select

    from app.models import AppNotification
    from app.services.scheduled_notification_jobs import run_daily_summary
    from tests.test_trade_purchases import _catalog_item_id as tp_item, _line_body, _supplier_id
    from tests.test_staff_financial_redaction import _staff_headers

    h, bid, _u = _register_and_business()
    today = date.today()
    yesterday = today - timedelta(days=1)

    async def run(d):
        async with async_session_factory() as db:
            return await run_daily_summary(db, today=d)

    async def mine():
        async with async_session_factory() as db:
            rows = await db.execute(
                select(AppNotification).where(
                    AppNotification.business_id == uuid.UUID(bid), AppNotification.kind == "daily_summary"
                )
            )
            return rows.scalars().all()

    asyncio.run(run(today))
    assert asyncio.run(mine()) == []  # new business: nothing to report

    sid, iid = _supplier_id(h, bid), tp_item(h, bid)
    r = client.post(
        f"/v1/businesses/{bid}/trade-purchases",
        headers=h,
        json={"purchase_date": yesterday.isoformat(), "supplier_id": sid, "lines": [_line_body(iid)]},
    )
    assert r.status_code == 201, r.text
    _staff_headers(h, bid)  # a staff user exists and must not get the summary

    assert asyncio.run(run(today)) >= 1
    assert asyncio.run(run(today)) == 0  # same day: deduped
    rows = asyncio.run(mine())
    assert len(rows) == 1 and "1 purchase yesterday" in (rows[0].body or "")


def test_weekly_ai_report_is_a_single_owner_notification_with_real_figures(monkeypatch):
    from datetime import date

    from sqlalchemy import select

    from app.config import get_settings
    from app.models import AppNotification
    from app.services import ai_reports
    from app.services.scheduled_notification_jobs import run_periodic_ai_report
    from tests.test_trade_purchases import _catalog_item_id as tp_item, _line_body, _supplier_id

    monkeypatch.setattr(get_settings(), "enable_ai", False)  # deterministic template wording
    h, bid, _u = _register_and_business()
    today = date.today()
    start, _end, _ = ai_reports.period_range("week", today)
    sid, iid = _supplier_id(h, bid), tp_item(h, bid)
    r = client.post(
        f"/v1/businesses/{bid}/trade-purchases",
        headers=h,
        json={"purchase_date": start.isoformat(), "supplier_id": sid, "lines": [_line_body(iid)]},
    )
    assert r.status_code == 201, r.text

    async def run():
        async with async_session_factory() as db:
            return await run_periodic_ai_report(db, "week", today=today)

    async def mine():
        async with async_session_factory() as db:
            rows = await db.execute(
                select(AppNotification).where(
                    AppNotification.business_id == uuid.UUID(bid), AppNotification.kind == "weekly_report"
                )
            )
            return rows.scalars().all()

    assert asyncio.run(run()) >= 1
    assert asyncio.run(run()) == 0  # deduped for the same week
    rows = asyncio.run(mine())
    assert len(rows) == 1 and "1 purchase" in rows[0].title and rows[0].action_route == "/reports/ai?period=week"
