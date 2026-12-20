"""Phase A of the AI assistant spec (AGENTS.md): the assistant must not save wrong money or wrong records."""
import uuid
from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.main import app
from tests.test_staff_financial_redaction import _owner_and_business
from tests.test_trade_purchases import _supplier_id

client = TestClient(app)


def _call(h, bid, name, args):
    return client.post(f"/v1/businesses/{bid}/agent/tools/{name}/call", headers=h, json={"args": args})


def _confirm(h, bid, token):
    return client.post(f"/v1/businesses/{bid}/agent/confirm", headers=h, json={"confirm_token": token})


def _item(h, bid, name, *, unit="bag", kg=50, **extra):
    cat = client.post(f"/v1/businesses/{bid}/item-categories", headers=h, json={"name": f"Cat {uuid.uuid4().hex[:6]}"})
    assert cat.status_code == 201, cat.text
    cid = cat.json()["id"]
    tid = client.get(f"/v1/businesses/{bid}/item-categories/{cid}/category-types", headers=h).json()[0]["id"]
    payload = {"category_id": cid, "type_id": tid, "name": name, "default_unit": unit, "stock_unit": unit}
    if unit == "bag":
        payload["default_kg_per_bag"] = kg
    payload.update(extra)
    r = client.post(f"/v1/businesses/{bid}/catalog-items", headers=h, json=payload)
    assert r.status_code == 201, r.text
    return name


def _setup():
    h, bid = _owner_and_business()
    sup = f"Sup{uuid.uuid4().hex[:6]}"
    _supplier_id(h, bid, name=sup)
    return h, bid, sup


def _saved_total(h, bid, args):
    p = _call(h, bid, "create_purchase", args)
    assert p.status_code == 200, p.text
    assert p.json()["status"] == "needs_confirm", p.text
    c = _confirm(h, bid, p.json()["confirm_token"])
    assert c.status_code == 200, c.text
    return c.json()["result"]["total_amount"]


def _rejected(h, bid, args):
    r = _call(h, bid, "create_purchase", args)
    assert r.json().get("status") != "needs_confirm", r.text
    d = r.json().get("detail")
    return d if isinstance(d, dict) else {"code": d, "message": ""}


# 1 + 2: rate basis
def test_rate_per_kg_on_bags_is_multiplied_by_kg_per_bag():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Sugar{uuid.uuid4().hex[:5]}")
    args = {"supplier": sup, "lines": [{"item": it, "qty": 50, "unit": "bag", "rate": 42, "rate_basis": "per_kg"}]}
    assert _saved_total(h, bid, args) == 105000


def test_rate_per_bag_stays_per_bag():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Sugar{uuid.uuid4().hex[:5]}")
    args = {"supplier": sup, "lines": [{"item": it, "qty": 10, "unit": "bag", "rate": 2100, "rate_basis": "per_bag"}]}
    assert _saved_total(h, bid, args) == 21000


def test_kg_quantity_never_takes_the_bag_rate():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Sugar{uuid.uuid4().hex[:5]}", default_landing_cost=2100, default_purchase_unit="bag")
    args = {"supplier": sup, "lines": [{"item": it, "qty": 100, "unit": "kg"}]}
    assert _saved_total(h, bid, args) == 4200


# 3: GST
def test_gst_from_catalog_is_added_and_inclusive_is_respected():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Dal{uuid.uuid4().hex[:5]}", tax_percent=5, hsn_code="1006")
    line = {"item": it, "qty": 10, "unit": "bag", "rate": 2100, "rate_basis": "per_bag"}
    assert _saved_total(h, bid, {"supplier": sup, "lines": [line]}) == 22050
    h2, bid2, sup2 = _setup()
    it2 = _item(h2, bid2, f"Dal{uuid.uuid4().hex[:5]}", tax_percent=5, hsn_code="1006")
    line2 = {"item": it2, "qty": 10, "unit": "bag", "rate": 2100, "rate_basis": "per_bag"}
    assert _saved_total(h2, bid2, {"supplier": sup2, "lines": [line2], "gst_inclusive": True}) == 21000


# 4: correction cancels the older card
def test_new_card_cancels_the_old_one():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Atta{uuid.uuid4().hex[:5]}")
    mk = lambda q: {"supplier": sup, "lines": [{"item": it, "qty": q, "unit": "bag", "rate": 2000, "rate_basis": "per_bag"}]}  # noqa: E731
    old = _call(h, bid, "create_purchase", mk(50)).json()["confirm_token"]
    new = _call(h, bid, "create_purchase", mk(60)).json()["confirm_token"]
    assert _confirm(h, bid, old).status_code == 400
    assert _confirm(h, bid, new).status_code == 200
    rows = client.get(f"/v1/businesses/{bid}/trade-purchases", headers=h).json()
    assert len(rows) == 1


# 5: dates
def test_odd_date_needs_confirmation():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Atta{uuid.uuid4().hex[:5]}")
    line = {"item": it, "qty": 1, "unit": "bag", "rate": 2000, "rate_basis": "per_bag"}
    far = (date.today() + timedelta(days=60)).isoformat()
    assert _rejected(h, bid, {"supplier": sup, "lines": [line], "purchase_date": far})["code"] == "odd_date"
    ok = _call(h, bid, "create_purchase", {"supplier": sup, "lines": [line], "purchase_date": far, "confirm_date": True})
    assert ok.json()["status"] == "needs_confirm"


# 6 + aliases + rate text
def test_whole_numbers_for_bags_and_unit_and_rate_text_are_understood():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Rice{uuid.uuid4().hex[:5]}")
    half = {"supplier": sup, "lines": [{"item": it, "qty": 2.5, "unit": "bag", "rate": 100, "rate_basis": "per_bag"}]}
    assert "whole" in _rejected(h, bid, half)["message"].lower()
    alias = {"supplier": sup, "lines": [{"item": it, "qty": 2, "unit": "Bags", "rate": "₹2,100", "rate_basis": "per_bag"}]}
    assert _saved_total(h, bid, alias) == 4200


def test_same_item_and_unit_twice_is_rejected_before_the_card():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Rice{uuid.uuid4().hex[:5]}")
    ln = {"item": it, "qty": 1, "unit": "bag", "rate": 100, "rate_basis": "per_bag"}
    assert "twice" in _rejected(h, bid, {"supplier": sup, "lines": [ln, ln]})["message"].lower()


def test_box_item_entered_as_pieces_is_rejected_before_the_card():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Soap{uuid.uuid4().hex[:5]}", unit="box")
    r = _rejected(h, bid, {"supplier": sup, "lines": [{"item": it, "qty": 3, "unit": "piece", "rate": 50}]})
    assert r["code"] in ("bad_unit", "bad_argument", "invalid_purchase", "needs_details")


# names
def test_partial_name_is_asked_not_picked_and_typos_get_suggestions():
    h, bid, sup = _setup()
    _item(h, bid, "RICE FLOUR")
    ln = {"qty": 1, "unit": "bag", "rate": 100, "rate_basis": "per_bag"}
    r = _rejected(h, bid, {"supplier": sup, "lines": [{**ln, "item": "rice"}]})
    assert "RICE FLOUR" in r["message"]
    r = _rejected(h, bid, {"supplier": sup, "lines": [{**ln, "item": "RICE FLOR"}]})
    assert "RICE FLOUR" in r["message"]


def test_all_missing_details_are_asked_together():
    h, bid, sup = _setup()
    a = _item(h, bid, f"Aaa{uuid.uuid4().hex[:5]}")
    b = _item(h, bid, f"Bbb{uuid.uuid4().hex[:5]}")
    r = _rejected(h, bid, {"supplier": sup, "lines": [{"item": a, "qty": 1, "unit": "bag"}, {"item": b, "qty": 1, "unit": "bag"}]})
    assert r["code"] == "needs_details"
    assert a in r["message"] and b in r["message"]


# failed confirm: plain message and a retry that works
def test_failed_confirm_gives_a_message_and_a_working_retry_and_save_anyway():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Atta{uuid.uuid4().hex[:5]}")
    args = {"supplier": sup, "lines": [{"item": it, "qty": 5, "unit": "bag", "rate": 2000, "rate_basis": "per_bag"}], "invoice_number": "INV-1"}
    assert _saved_total(h, bid, args) == 10000
    again = _call(h, bid, "create_purchase", args).json()["confirm_token"]
    c = _confirm(h, bid, again)
    assert c.status_code == 409, c.text
    d = c.json()["detail"]
    assert d["code"] == "duplicate_purchase" and d["message"] and "purchase_failed" not in d["message"]
    assert d["save_anyway_token"]
    ok = _confirm(h, bid, d["save_anyway_token"])
    assert ok.status_code == 200, ok.text
    assert len(client.get(f"/v1/businesses/{bid}/trade-purchases", headers=h).json()) == 2
