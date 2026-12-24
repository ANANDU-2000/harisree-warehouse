"""The ten other changes: what is asked, who may, what is saved, and that a second tap never saves twice."""

import pytest

from app.routers import agent_live
from tests.test_staff_financial_redaction import _staff_headers
from tests.test_stock_in_hand import Shop, client


@pytest.fixture(autouse=True)
def _fast(monkeypatch):
    monkeypatch.setattr(agent_live, "MIN_READ_S", 0.0)


class S(Shop):
    def __init__(self):
        super().__init__()
        self.staff = _staff_headers(self.h, self.bid)

    def post(self, path, body=None):
        return super().post(path, {**body, "force_duplicate": True} if path == "/trade-purchases" else body)

    def raw(self, path, action, values=None, said=None, who=None):
        return client.post(f"{self.base}/agent/{path}", headers=who or self.h, json={"action": action, "draft": values or {}, "said": said or {}})

    def form(self, action, said, values=None, who=None):
        r = self.raw("change-card", action, values, said, who)
        assert r.status_code == 200, r.text
        return r.json()

    def save(self, card, who=None):
        return self.raw("change-card/save", card["action"], card["values"], who=who)

    def bill(self, pid):
        return self.req("GET", f"/trade-purchases/{pid}")


@pytest.fixture(scope="module")
def s():
    return S()


def asked(card):
    return {i["field"]: i["message"] for i in card["issues"]}


def test_supplier_asks_for_name_and_place_and_never_saves_two(s):
    a = s.form("create_supplier", {"phone": "98765"})
    assert set(asked(a)) == {"name", "place", "phone"} and s.save(a).status_code == 422
    b = s.form("create_supplier", {"name": "Malabar Traders", "place": "Kochi", "phone": "98765 43210", "gst": "32aabct1332l1zv"}, a["values"])
    assert b["ready"], b
    r = s.save(b)
    assert r.status_code == 200 and r.json()["to"].startswith("/contacts/supplier/")
    again = s.save(b)
    assert again.status_code == 422 and "already there" in again.text
    near = s.form("create_supplier", {"name": "Malabar Trader", "place": "Kochi"})
    assert near["ask_new"] and "Is it the same as Malabar Traders" in asked(near)["name"]
    assert s.form("create_supplier", {"is_new": True}, near["values"])["ready"]
    assert "same phone" in s.form("create_supplier", {"name": "Other House", "place": "Aluva", "phone": "+91 9876543210"})["warning"]


def test_broker_category_and_subcategory(s):
    b = s.form("create_broker", {"name": "Raju", "commission": 120})
    assert "commission" in asked(b)
    b = s.form("create_broker", {"commission": 2}, b["values"])
    assert s.save(b).status_code == 200
    c = s.form("create_category", {"name": "Spices"})
    assert s.save(c).status_code == 200
    t = s.form("create_subcategory", {"name": "Pepper", "category": "spice"})
    assert "category" in asked(t) and t["values"]["category_picks"][0][1] == "Spices"
    t = s.form("create_subcategory", {"category": "spices"}, t["values"])
    assert s.save(t).status_code == 200


def test_edit_item_shows_old_and_new(s):
    a = s.form("edit_item", {"item": "Rice Bag"})
    assert "Nothing is changed" in asked(a)["reorder"]
    a = s.form("edit_item", {"reorder": 12, "sell": 130, "rack": "A2"}, a["values"])
    assert a["ready"], a
    assert s.save(a).status_code == 200
    assert float(s.req("GET", f"/stock/{s.iid}")["reorder_level"]) == 12
    assert float(s.req("GET", f"/catalog-items/{s.iid}")["default_selling_cost"]) == 130
    b = s.form("edit_item", {"item": "rice bag", "reorder": 5})
    f = {x["key"]: x for x in b["fields"]}
    assert (f["reorder"]["was"], f["reorder"]["value"], f["rack"]["was"]) == (12, 5, "A2")


def test_receive_needs_every_quantity_and_adds_stock_once(s):
    pid, _ = s.buy(10)
    no = s.bill(pid)["human_id"]
    a = s.form("receive_goods", {"bill": no})
    assert list(asked(a).values()) == ["How much was received?"]
    a = s.form("receive_goods", {"lines": [{"item": "rice", "received": 9, "damaged": 1}]}, a["values"])
    assert a["ready"] and "1 piece short" in a["warning"]
    before = s.now()[0]
    assert s.save(a).status_code == 200
    assert s.save(a).status_code == 422
    assert s.now()[0] == before + 9
    assert s.bill(pid)["delivery_status"] == "stock_committed"


def test_damage_not_more_than_came_and_a_double_tap_is_one(s):
    pid, _ = s.buy(10)
    no = s.bill(pid)["human_id"]
    a = s.form("report_damage", {"bill": no, "qty": 11})
    assert "Only 10" in asked(a)["qty"] and "reason" in asked(a)
    a = s.form("report_damage", {"qty": 2, "reason": "wet"}, a["values"])
    assert a["ready"], a
    assert s.save(a).status_code == 200 and s.save(a).status_code == 200
    assert len(s.req("GET", f"/trade-purchases/{pid}/damage-reports")) == 1


def test_payments_add_up_and_never_pass_the_balance(s):
    pid, _ = s.buy(10)
    no = s.bill(pid)["human_id"]
    a = s.form("supplier_payment", {"bill": no, "amount": 400})
    r = s.save(a)
    assert r.status_code == 200 and "Balance ₹600" in r.json()["say"]["en"]
    twice = s.save(a)  # the same form again: the paid amount it shows is not true any more
    assert twice.status_code == 409 and "Another payment" in twice.text
    assert "More than the balance, ₹600" in asked(s.form("supplier_payment", {"bill": no, "amount": 700}))["amount"]
    b = s.form("supplier_payment", {"bill": no, "full": True})
    assert b["values"]["amount"] == 600 and s.save(b).status_code == 200
    assert float(s.bill(pid)["paid_amount"]) == 1000
    assert "already paid" in asked(s.form("supplier_payment", {"bill": no, "amount": 1}))["bill"]


def test_the_page_routes_tell_when_a_payment_is_too_large(s):
    pid, _ = s.buy(10)
    base = f"{s.base}/trade-purchases/{pid}"
    r = client.patch(f"{base}/payment", headers=s.h, json={"paid_amount": "1001"})
    assert r.status_code == 400 and "more than that" in r.text
    assert client.post(f"{base}/payments", headers=s.h, json={"amount": "300"}).status_code == 200
    r = client.post(f"{base}/payments", headers=s.h, json={"amount": "300", "paid_before": "300"})
    assert float(r.json()["paid_amount"]) == 600
    assert client.post(f"{base}/payments", headers=s.h, json={"amount": "300", "paid_before": "300"}).status_code == 409
    assert client.post(f"{base}/payments", headers=s.h, json={"amount": "500"}).status_code == 400
    assert client.post(f"{base}/payments", headers=s.staff, json={"amount": "1"}).status_code == 403


def test_a_delivery_cannot_be_checked_without_its_lines(s):
    pid, _ = s.buy(10)
    s.post(f"/trade-purchases/{pid}/arrive", {})
    r = client.post(f"{s.base}/trade-purchases/{pid}/verify", headers=s.h, json={"lines": []})
    assert r.status_code in (400, 422) and "every item" in r.text


def test_edit_and_cancel_a_bill(s):
    pid, _ = s.buy(10)
    no = s.bill(pid)["human_id"]
    a = s.form("edit_purchase", {"bill": no, "qty": 12, "rate": 90})
    assert {x["key"]: x["was"] for x in a["fields"]} == {"qty": 10, "rate": 100, "sell": None}
    assert s.save(a).status_code == 200
    got = s.bill(pid)
    assert float(got["lines"][0]["qty"]) == 12 and float(got["total_amount"]) == 1080
    c = s.form("cancel_purchase", {"bill": no})
    assert "reason" in asked(c)
    c = s.form("cancel_purchase", {"reason": "Wrong supplier"}, c["values"])
    assert s.save(c).status_code == 200 and s.bill(pid)["status"] == "cancelled"
    assert "already cancelled" in asked(s.form("cancel_purchase", {"bill": no, "reason": "x"}))["bill"]
    assert "cancelled" in asked(s.form("edit_purchase", {"bill": no, "qty": 1}))["bill"]


def test_a_received_bill_is_not_edited(s):
    pid, _ = s.bought(10)
    a = s.form("edit_purchase", {"bill": s.bill(pid)["human_id"], "qty": 5})
    assert "already received" in asked(a)["bill"]
    assert "out of System stock" in s.form("cancel_purchase", {"bill": s.bill(pid)["human_id"]})["warning"]


def test_staff_may_receive_and_report_damage_only_and_see_no_money(s):
    for action in ("create_supplier", "create_broker", "create_category", "create_subcategory", "supplier_payment", "edit_purchase", "cancel_purchase"):
        assert s.raw("change-card", action, who=s.staff).status_code == 403, action
        assert s.raw("change-card/save", action, who=s.staff).status_code == 403, action
    a = s.form("edit_item", {"item": "Rice Bag", "sell": 1, "reorder": 7}, who=s.staff)
    assert "sell" not in a["values"] and all(f["kind"] != "money" for f in a["fields"])
    pid, _ = s.buy(3)
    r = s.form("receive_goods", {"bill": s.bill(pid)["human_id"], "all_received": True}, who=s.staff)
    assert r["ready"] and "₹" not in str(r) and s.save(r, s.staff).status_code == 200


def test_voice_saves_a_supplier_on_yes_but_a_payment_needs_a_tap(s):
    r = s.raw("live/change", "create_supplier", said={"name": "Kerala Stores", "place": "Thrissur"}).json()
    assert r["tell"]["read_back"]["en"] == "New supplier: Kerala Stores, Place Thrissur. Shall I save it?"
    yes = lambda code, draft: client.post(f"{s.base}/agent/live/yes", headers=s.h, json={"code": code, "heard": "yes save", "draft": draft})  # noqa: E731
    assert yes(r["code"], {**r["card"]["values"], "place": "Aluva"}).status_code == 409
    r = s.raw("live/change", "create_supplier", r["card"]["values"]).json()
    assert yes(r["code"], r["card"]["values"]).status_code == 200
    pid, _ = s.buy(2)
    p = s.raw("live/change", "supplier_payment", said={"bill": s.bill(pid)["human_id"], "amount": 50}).json()
    assert "code" not in p and "press Save" in p["tell"]["needs_tap"]


def test_a_supplier_name_with_several_open_bills_asks_which(s):
    s.buy(1)
    s.buy(1)
    a = s.form("cancel_purchase", {"bill": "sup"})
    assert a["fields"][0]["kind"] == "pick" and len(a["fields"][0]["options"]) > 1
