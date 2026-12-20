import uuid

from fastapi.testclient import TestClient

from app.main import app
from tests.test_staff_financial_redaction import _owner_and_business, _staff_headers

client = TestClient(app)


def _item(h, bid):
    from tests.test_staff_financial_redaction import _catalog_item_id

    return _catalog_item_id(h, bid)[0]


def _stock(h, bid, iid):
    return float(client.get(f"/v1/businesses/{bid}/stock/{iid}", headers=h).json()["current_stock"])


def _add_stock(h, bid, iid, qty):
    r = client.post(
        f"/v1/businesses/{bid}/stock/{iid}/physical-update",
        headers=h,
        json={"counted_qty": str(qty), "adjustment_type": "correction", "reason": "test"},
    )
    assert r.status_code == 200, r.text


def _sell(h, bid, iid, qty="3", rate="50", **extra):
    return client.post(
        f"/v1/businesses/{bid}/sales", headers=h,
        json={"lines": [{"item_id": iid, "qty": qty, "rate": rate}], **extra},
    )


def test_sale_totals_stock_payment_and_void():
    h, bid = _owner_and_business()
    iid = _item(h, bid)
    _add_stock(h, bid, iid, 10)
    r = _sell(h, bid, iid, "3", "50", customer_name="Ravi", discount="10", paid_amount="40", payment_mode="cash")
    assert r.status_code == 201, r.text
    s = r.json()
    assert s["bill_number"].startswith("SB-") and s["customer_name"] == "Ravi"
    assert s["subtotal"] == "150.00" and s["total"] == "140.00" and s["balance"] == "100.00"
    assert _stock(h, bid, iid) == 7
    # pay the rest, but not more than is due
    assert client.post(f"/v1/businesses/{bid}/sales/{s['id']}/payments", headers=h, json={"amount": "500"}).status_code == 422
    p = client.post(f"/v1/businesses/{bid}/sales/{s['id']}/payments", headers=h, json={"amount": "100", "mode": "upi"})
    assert p.status_code == 200 and p.json()["balance"] == "0.00"
    # void puts the stock back, once
    v = client.post(f"/v1/businesses/{bid}/sales/{s['id']}/void", headers=h, json={"reason": "wrong item"})
    assert v.status_code == 200 and v.json()["status"] == "void"
    assert _stock(h, bid, iid) == 10
    assert client.post(f"/v1/businesses/{bid}/sales/{s['id']}/void", headers=h, json={"reason": "again"}).status_code == 409
    # second bill gets the next number
    r2 = _sell(h, bid, iid, "1", "50")
    assert r2.json()["bill_number"] != s["bill_number"]


def test_sale_rejects_overselling_and_changes_nothing():
    h, bid = _owner_and_business()
    iid = _item(h, bid)
    _add_stock(h, bid, iid, 2)
    r = _sell(h, bid, iid, "5", "50")
    assert r.status_code == 422 and r.json()["detail"]["code"] == "not_enough_stock"
    assert _stock(h, bid, iid) == 2
    assert client.get(f"/v1/businesses/{bid}/sales", headers=h).json() == []


def test_sale_validation_and_idempotency():
    h, bid = _owner_and_business()
    iid = _item(h, bid)
    _add_stock(h, bid, iid, 10)
    assert client.post(f"/v1/businesses/{bid}/sales", headers=h, json={"lines": []}).status_code == 422
    assert _sell(h, bid, iid, "1", "50", paid_amount="999").status_code == 422
    assert _sell(h, bid, iid, "1", "50", payment_mode="barter").status_code == 422
    assert _sell(h, bid, uuid.uuid4().hex and str(uuid.uuid4())).status_code == 404
    a = _sell(h, bid, iid, "1", "50", idempotency_key="k1")
    b = _sell(h, bid, iid, "1", "50", idempotency_key="k1")
    assert a.json()["id"] == b.json()["id"] and _stock(h, bid, iid) == 9


def test_sales_summary_permissions_and_other_business():
    h, bid = _owner_and_business()
    iid = _item(h, bid)
    _add_stock(h, bid, iid, 10)
    _sell(h, bid, iid, "2", "50")
    t = client.get(f"/v1/businesses/{bid}/sales/summary", headers=h, params={"date_from": "2000-01-01", "date_to": "2999-01-01"}).json()
    assert t["bills"] == 1 and t["total"] == 100.0
    staff = _staff_headers(h, bid)
    assert client.get(f"/v1/businesses/{bid}/sales/summary", headers=staff, params={"date_from": "2000-01-01", "date_to": "2999-01-01"}).status_code == 403
    sid = client.get(f"/v1/businesses/{bid}/sales", headers=h).json()[0]["id"]
    assert client.post(f"/v1/businesses/{bid}/sales/{sid}/void", headers=staff, json={"reason": "x"}).status_code == 403
    other, _ = _owner_and_business()
    assert client.get(f"/v1/businesses/{bid}/sales", headers=other).status_code == 403


def test_assistant_sale_flow_needs_confirm_and_checks_stock():
    h, bid = _owner_and_business()
    iid = _item(h, bid)
    name = client.get(f"/v1/businesses/{bid}/stock/{iid}", headers=h).json()["name"]
    _add_stock(h, bid, iid, 5)
    base = f"/v1/businesses/{bid}/agent"
    call = lambda n, a: client.post(f"{base}/tools/{n}/call", headers=h, json={"args": a})  # noqa: E731
    # more than in stock: refused at propose time
    assert call("create_sale", {"lines": [{"item": name, "qty": 9, "rate": 50}]}).json().get("status") != "needs_confirm"
    p = call("create_sale", {"lines": [{"item": name, "qty": 2, "rate": 50}], "customer": "Anil", "paid_amount": 40, "payment_mode": "cash"})
    assert p.json()["status"] == "needs_confirm" and "out of stock" in p.json()["summary"]
    assert _stock(h, bid, iid) == 5
    assert client.post(f"{base}/confirm", headers=h, json={"confirm_token": p.json()["confirm_token"]}).status_code == 200
    assert _stock(h, bid, iid) == 3
    bill = client.get(f"/v1/businesses/{bid}/sales", headers=h).json()[0]
    pay = call("record_sale_payment", {"bill": bill["bill_number"], "amount": 60})
    assert pay.json()["status"] == "needs_confirm"
    assert client.post(f"{base}/confirm", headers=h, json={"confirm_token": pay.json()["confirm_token"]}).status_code == 200
    assert client.get(f"/v1/businesses/{bid}/sales/{bill['id']}", headers=h).json()["balance"] == "0.00"
    assert call("recent_sales", {}).status_code == 200
