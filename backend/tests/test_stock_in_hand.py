"""In hand = System + (last count - System when counted). A count never changes System."""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.database import async_session_factory
from app.main import app
from app.services.stock_count_alerts import unusual_drop
from app.services.stock_in_hand import CountEffect, in_hand_history, in_hand_map
from tests.test_purchase_stock_reversal import _register_owner

client = TestClient(app)


class Shop:
    def __init__(self, reorder: int = 0):
        self.h, self.bid = _register_owner()
        self.base = f"/v1/businesses/{self.bid}"
        cat = self.post("/item-categories", {"name": "Rice"})["id"]
        self.sup = self.post("/suppliers", {"name": "Sup", "phone": "9000000199", "gst_number": "22AAAAA0000A1Z6"})["id"]
        item = self.post(
            "/catalog-items",
            {"category_id": cat, "name": "Rice Bag", "default_unit": "piece", "default_supplier_ids": [self.sup]},
        )
        self.iid, self.token = item["id"], item["public_token"]
        if reorder:
            self.req("PATCH", f"/catalog-items/{self.iid}", {"reorder_level": reorder})

    def req(self, method, path, body=None):
        r = client.request(method, self.base + path, headers=self.h, json=body)
        assert r.status_code < 300, (method, path, r.text)
        return r.json() if r.content else None

    def post(self, path, body=None):
        return self.req("POST", path, body)

    def buy(self, qty):
        p = self.post("/trade-purchases", {
            "supplier_id": self.sup, "purchase_date": datetime.now().date().isoformat(), "status": "confirmed",
            "lines": [{"catalog_item_id": self.iid, "item_name": "Rice Bag", "qty": str(qty), "unit": "piece",
                       "purchase_rate": "100", "landing_cost": "100"}],
        })
        return p["id"], p["lines"][0]["id"]

    def receive(self, bill, qty):
        pid, line = bill
        self.post(f"/trade-purchases/{pid}/arrive", {})
        self.post(f"/trade-purchases/{pid}/verify",
                  {"lines": [{"line_id": line, "received_qty": str(qty), "damaged_qty": "0", "return_qty": "0"}]})
        self.post(f"/trade-purchases/{pid}/commit-stock")

    def bought(self, qty):
        bill = self.buy(qty)
        self.receive(bill, qty)
        return bill

    def count(self, qty):
        return self.post(f"/stock/{self.iid}/physical-count", {"counted_qty": qty})

    def set_system(self, qty):
        return self.req("PATCH", f"/stock/{self.iid}", {"new_qty": qty, "adjustment_type": "correction", "reason": "fix"})

    def now(self):
        """(System, In hand), after checking that every page and the replayed history agree."""
        d = self.req("GET", f"/stock/{self.iid}")
        hand = float(d["in_hand"])
        row = next(i for i in self.req("GET", "/stock/list?per_page=50")["items"] if i["id"] == self.iid)
        look = self.req("GET", f"/stock/barcode/lookup?code={self.token}")
        pub = client.get(f"/public/items/{self.token}.json").json()
        assert (float(row["in_hand"]), float(look["in_hand"]), pub["in_hand"]) == (hand, hand, hand)
        assert row["stock_status"] == d["stock_status"] == pub["status"]

        async def both():
            async with async_session_factory() as db:
                iid, bid = uuid.UUID(self.iid), uuid.UUID(self.bid)
                return (await in_hand_map(db, bid, [iid]))[iid], (await in_hand_history(db, bid, [iid])).get(iid)

        sql, steps = asyncio.run(both())
        assert float(sql) == hand
        if steps:
            assert float(steps[-1].after) == hand
        return float(d["current_stock"]), hand

    def alerts(self):
        return [n for n in client.get(f"{self.base}/notifications", headers=self.h).json()
                if n["kind"] == "count_mismatch"]


def test_owner_example_row_by_row():
    s = Shop()
    s.bought(50)
    assert s.now() == (50, 50)
    c = s.count(47)
    assert (float(c["expected_qty"]), float(c["gap_qty"])) == (50, 3)
    assert s.now() == (50, 47)
    s.bought(20)
    assert s.now() == (70, 67)
    assert float(s.count(60)["gap_qty"]) == 7
    assert s.now() == (70, 60)
    day = s.req("GET", "/stock/physical-counts/summary")
    row = day["items"][0]
    assert (row["received"], row["sold"], row["extra"], row["closing"]) == (70, 10, 0, 60)
    assert row["opening"] + row["received"] - row["sold"] + row["extra"] + row["other"] == row["closing"]
    assert day["items_not_counted"] == 0


def test_low_and_out_follow_in_hand():
    s = Shop(reorder=10)
    s.bought(50)
    before = s.req("GET", "/stock/alerts/summary")
    assert (before["low_stock"], before["out_of_stock"]) == (0, 0)
    s.count(4)
    cat = s.req("GET", f"/catalog-items/{s.iid}")["category_id"]
    never = s.post("/catalog-items", {"category_id": cat, "name": "Never Bought", "default_unit": "piece",
                                      "default_supplier_ids": [s.sup]})["id"]

    def ids(status):
        return {r["id"] for r in s.req("GET", f"/stock/list?status={status}&per_page=500")["items"]}

    assert s.iid in ids("low") and s.iid in ids("shortage")
    # Nobody ever stocked it: "not counted", never a shortage that pushes real ones off the Low stock page.
    assert never in ids("not_counted") and never not in ids("shortage")
    s.count(0)
    assert s.now() == (50, 0)
    assert s.req("GET", "/stock/alerts/summary")["active_out_of_stock"] == 1


def test_system_correction_is_a_new_start_and_undo_restores_the_count():
    s = Shop()
    s.bought(50)
    s.count(40)
    s.set_system(45)
    assert s.now() == (45, 45)
    s.post(f"/stock/{s.iid}/undo-last")
    assert s.now() == (50, 40)


def test_editing_a_bill_counted_on_the_shelf_keeps_the_count():
    s = Shop()
    pid, _ = s.bought(50)
    s.count(47)
    s.req("PATCH", f"/trade-purchases/{pid}/delivery", {"is_delivered": False})
    assert s.now() == (0, 47)


def test_reverting_a_bill_received_after_the_count_removes_it():
    s = Shop()
    s.bought(50)
    s.count(47)
    pid, _ = s.bought(20)
    assert s.now() == (70, 67)
    s.req("PATCH", f"/trade-purchases/{pid}/delivery", {"is_delivered": False})
    assert s.now() == (50, 47)


def test_undo_own_count():
    s = Shop()
    s.bought(50)
    first = s.count(47)
    second = s.count(5)
    s.req("DELETE", f"/stock/{s.iid}/physical-count/{second['id']}")
    assert s.now() == (50, 47)
    s.req("DELETE", f"/stock/{s.iid}/physical-count/{first['id']}")
    assert s.now() == (50, 50)
    r = client.delete(f"{s.base}/stock/{s.iid}/physical-count/{first['id']}", headers=s.h)
    assert r.status_code == 404


def test_count_above_expected_alerts_owner_with_the_pending_bill():
    s = Shop()
    s.bought(50)
    s.count(47)
    assert s.alerts() == []
    pid, _ = s.buy(20)
    s.count(67)
    alert = s.alerts()[0]
    assert alert["action_route"] == f"/purchase/detail/{pid}"


def test_low_count_alerts_at_once_and_only_once_a_day():
    s = Shop(reorder=30)
    s.bought(50)
    s.count(40)
    low = lambda: [n for n in s.req("GET", "/notifications?limit=50") if n["kind"] == "low_stock"]  # noqa: E731
    assert low() == []
    s.count(12)
    s.count(11)
    assert [n["body"] for n in low()] == ["12 PIECE left. Reorder level 30. Order 18 PIECE or more."]


def test_home_totals_show_shelf_and_system_in_bags_and_kg():
    s = Shop()
    s.req("PATCH", f"/catalog-items/{s.iid}", {"default_unit": "bag", "stock_unit": "BAG", "default_kg_per_bag": 50})
    keys = ("physical_bags", "physical_kg", "system_bags", "system_kg", "unchecked_items")
    totals = lambda: tuple(s.req("GET", "/stock/inventory-summary")[k] for k in keys)  # noqa: E731
    s.req("PATCH", f"/stock/{s.iid}", {"new_qty": 40, "adjustment_type": "correction", "reason": "start"})
    assert totals() == (40, 2000, 40, 2000, 1)
    s.count(30)
    assert totals() == (30, 1500, 40, 2000, 0)

    for unit, key in (("tin", "tins"), ("box", "boxes")):
        s.req("PATCH", f"/catalog-items/{s.iid}", {"default_unit": unit, "stock_unit": "PCS"})
        t = s.req("GET", "/stock/inventory-summary")
        assert (t[f"physical_{key}"], t[f"system_{key}"], t["physical_bags"]) == (30, 40, 0), (unit, t)


def test_public_page_shows_only_safe_fields():
    s = Shop()
    s.bought(5)
    r = client.get(f"/public/items/{s.token}.json")
    assert r.headers["cache-control"] == "no-store"
    assert set(r.json()) == {"name", "category", "item_code", "barcode", "in_hand", "stock_unit", "status",
                             "rack_location", "last_stock_updated_at"}


def test_unusual_drop_needs_history_and_three_times_the_usual():
    t0 = datetime(2026, 1, 1, tzinfo=timezone.utc)

    def run(gaps):
        return [CountEffect(uuid.uuid4(), t0 + timedelta(days=i), 100, 100 - g, i == 0) for i, g in enumerate(gaps)]

    assert not unusual_drop(run([0, 40]))
    assert not unusual_drop(run([0, 5, 5, 5, 5, 12]))
    assert unusual_drop(run([0, 5, 5, 5, 5, 40]))
