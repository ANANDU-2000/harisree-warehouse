"""Alerts say who, what, how much and when; money goes to the owner only; staff never get what is about them."""

import asyncio
import uuid

from app.database import async_session_factory
from app.services.scheduled_notification_jobs import run_evening_summary
from tests.test_staff_financial_redaction import _staff_headers
from tests.test_stock_in_hand import Shop, client


class Team(Shop):
    def __init__(self, reorder: int = 0):
        super().__init__(reorder)
        self.owner = self.h
        self.staff = _staff_headers(self.owner, self.bid)
        self.manager = _staff_headers(self.owner, self.bid, role="manager")

    def by(self, who, fn, *a):
        self.h = who
        try:
            return fn(*a)
        finally:
            self.h = self.owner

    def got(self, who, *kinds):
        return [n for n in client.get(f"{self.base}/notifications?per_page=100", headers=who).json() if n["kind"] in kinds]


def test_a_big_loss_names_the_person_and_only_the_owner_sees_money():
    t = Team()
    t.bought(100)
    t.count(100)
    t.by(t.staff, t.count, 60)
    n = t.got(t.owner, "count_mismatch")[0]
    assert n["title"] == "40 pieces sold or missing: Rice Bag"
    assert "counted 60 pieces at " in n["body"] and "The app expected 100 pieces." in n["body"] and "About ₹4,000" in n["body"]
    assert n["action_route"] == f"/catalog/item/{t.iid}"
    m = t.got(t.manager, "count_mismatch")[0]
    assert "₹" not in m["body"] and m["title"] == n["title"]
    assert t.got(t.staff, "count_mismatch") == []


def test_a_second_loss_the_same_day_comes_again_and_a_better_count_does_not():
    t = Team()
    t.bought(100)
    t.count(100)
    t.count(60)
    first = t.got(t.owner, "count_mismatch")[0]
    client.patch(f"{t.base}/notifications/{first['id']}", headers=t.owner, json={"read": True})
    t.count(50)
    again = t.got(t.owner, "count_mismatch")
    assert len(again) == 1 and again[0]["read_at"] is None
    assert again[0]["title"] == "50 pieces sold or missing: Rice Bag" and "50 pieces sold or missing today in all" in again[0]["body"]
    client.patch(f"{t.base}/notifications/{first['id']}", headers=t.owner, json={"read": True})
    t.count(50)
    assert t.got(t.owner, "count_mismatch")[0]["read_at"] is not None


def test_a_normal_days_sale_is_not_an_alert():
    t = Team()
    t.bought(100)
    t.count(100)
    t.count(90)
    assert t.got(t.owner, "count_mismatch") == []


def test_system_stock_changed_by_a_manager_tells_the_owner_not_the_staff_or_the_manager():
    t = Team()
    t.bought(50)
    t.by(t.manager, t.set_system, 43)
    n = t.got(t.owner, "stock_variance")
    assert len(n) == 1 and n[0]["title"] == "System stock 7 pieces less: Rice Bag"
    assert "changed System stock from 50 pieces to 43 pieces at " in n[0]["body"]
    assert t.got(t.manager, "stock_variance") == [] and t.got(t.staff, "stock_variance") == []
    t.set_system(40)  # the owner's own change
    assert len(t.got(t.owner, "stock_variance")) == 1


def test_a_deleted_bill_and_a_very_different_price():
    t = Team()
    t.bought(10)

    def dear():
        return t.post("/trade-purchases", {
            "supplier_id": t.sup, "purchase_date": "2026-01-05", "status": "confirmed",
            "lines": [{"catalog_item_id": t.iid, "item_name": "Rice Bag", "qty": "3", "unit": "piece", "purchase_rate": "140", "landing_cost": "140"}],
        })

    bill = t.by(t.manager, dear)
    n = t.got(t.owner, "rate_change")
    assert len(n) == 1 and "Rice Bag: ₹140 a piece, last time ₹100 (up 40%)" in n[0]["body"]
    assert t.got(t.manager, "rate_change") == [] and t.got(t.staff, "rate_change") == []
    t.by(t.manager, t.req, "POST", f"/trade-purchases/{bill['id']}/cancel")
    gone = t.got(t.owner, "bill_removed")
    assert gone[0]["title"] == f"Bill cancelled: {bill['human_id']}" and "₹420" in gone[0]["body"]
    assert t.got(t.manager, "bill_removed") == [] and t.got(t.staff, "bill_removed") == []


def test_the_evening_message_comes_once_with_money_for_the_owner_only():
    t = Team(reorder=30)
    t.bought(50)
    t.count(50)
    t.by(t.staff, t.count, 20)

    async def run():
        async with async_session_factory() as db:
            await run_evening_summary(db)
            await run_evening_summary(db)

    asyncio.run(run())
    n = t.got(t.owner, "evening_summary")
    assert len(n) == 1
    body = n[0]["body"]
    assert "Counted: 1 item by 2 people, 0 not counted." in body and "Sold or missing: Rice Bag 30 pieces." in body
    assert "Received: PUR-" in body and "Low: 1 item, first Rice Bag." in body and "Worked: " in body and "last " in body
    assert "Bought: ₹5,000." in body
    m = t.got(t.manager, "evening_summary")
    assert len(m) == 1 and "₹" not in m[0]["body"]
    assert t.got(t.staff, "evening_summary") == []


def test_items_that_do_not_move_are_told_on_monday_only(monkeypatch):
    from datetime import date

    from app.services import business_time, scheduled_notification_jobs as jobs

    t = Team()
    t.bought(50)
    t.count(50)

    async def run(day):
        async with async_session_factory() as db:
            assert await jobs._not_moving(db, uuid.UUID(t.bid)) == []  # bought today
            monkeypatch.setattr(jobs, "_not_moving", two)
            monkeypatch.setattr(business_time, "business_today", lambda: day)
            await run_evening_summary(db)
            monkeypatch.undo()

    async def two(_db, _bid):
        return ["OLD RICE", "OLD DAL"]

    asyncio.run(run(date(2026, 12, 22)))  # Tuesday
    assert "Not moving" not in t.got(t.manager, "evening_summary")[0]["body"]
    asyncio.run(run(date(2026, 12, 21)))  # Monday
    assert any("Not moving for 60 days: 2 items, most stock: OLD RICE, OLD DAL." in n["body"] for n in t.got(t.manager, "evening_summary"))
