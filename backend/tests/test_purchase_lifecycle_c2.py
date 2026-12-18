"""C2: lifecycle gaps - commit idempotency, edit before commit, physical-count idempotency key."""

import uuid
from datetime import date

from fastapi.testclient import TestClient

from app.main import app
from tests.test_trade_purchases import (
    _arrive_verify_commit,
    _catalog_item_id,
    _line_body,
    _register_and_business,
    _supplier_id,
)

client = TestClient(app)


def _stock(h, bid, iid) -> float:
    r = client.get(f"/v1/businesses/{bid}/stock/{iid}", headers=h)
    assert r.status_code == 200, r.text
    return float(r.json()["current_stock"])


def _purchase(h, bid, sid, iid, qty=10):
    line = _line_body(iid)
    line["qty"] = qty
    r = client.post(
        f"/v1/businesses/{bid}/trade-purchases",
        headers=h,
        json={"purchase_date": date.today().isoformat(), "status": "confirmed", "supplier_id": sid, "lines": [line]},
    )
    assert r.status_code == 201, r.text
    return r.json()


def test_commit_stock_twice_adds_stock_once():
    h, bid = _register_and_business()
    sid, iid = _supplier_id(h, bid), _catalog_item_id(h, bid)
    p = _purchase(h, bid, sid, iid)
    _arrive_verify_commit(h, bid, p)
    assert abs(_stock(h, bid, iid) - 10.0) < 0.001
    again = client.post(f"/v1/businesses/{bid}/trade-purchases/{p['id']}/commit-stock", headers=h)
    assert again.status_code in (200, 409), again.text  # idempotent or refused, never a second add
    assert abs(_stock(h, bid, iid) - 10.0) < 0.001


def test_edit_before_commit_changes_the_purchase_not_the_stock():
    h, bid = _register_and_business()
    sid, iid = _supplier_id(h, bid), _catalog_item_id(h, bid)
    p = _purchase(h, bid, sid, iid, qty=10)
    assert _stock(h, bid, iid) == 0
    line = _line_body(iid)
    line["qty"] = 6
    upd = client.put(
        f"/v1/businesses/{bid}/trade-purchases/{p['id']}",
        headers=h,
        json={"purchase_date": p["purchase_date"], "status": "confirmed", "supplier_id": sid, "lines": [line]},
    )
    assert upd.status_code == 200, upd.text
    assert float(upd.json()["lines"][0]["qty"]) == 6.0
    assert _stock(h, bid, iid) == 0  # nothing delivered yet
    committed = _arrive_verify_commit(h, bid, upd.json())
    assert committed["delivery_status"] == "stock_committed"
    assert abs(_stock(h, bid, iid) - 6.0) < 0.001  # the EDITED quantity is what lands


def test_physical_count_same_idempotency_key_records_once():
    h, bid = _register_and_business()
    iid = _catalog_item_id(h, bid)
    url = f"/v1/businesses/{bid}/stock/{iid}/physical-count"
    key = "c2:" + uuid.uuid4().hex
    first = client.post(url, headers=h, json={"counted_qty": 4, "idempotency_key": key})
    second = client.post(url, headers=h, json={"counted_qty": 4, "idempotency_key": key})
    assert first.status_code == 200 and second.status_code == 200, (first.text, second.text)
    assert first.json()["id"] == second.json()["id"]
    rows = client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=h).json()
    assert len([r for r in rows if r["item_id"] == iid]) == 1
    other = client.post(url, headers=h, json={"counted_qty": 4, "idempotency_key": "c2:" + uuid.uuid4().hex})
    assert other.json()["id"] != first.json()["id"]



def test_write_responses_reflect_the_write_not_the_previous_state():
    """C2b: every write endpoint's response must equal a fresh GET (no stale ORM state)."""
    h, bid = _register_and_business()
    sid, iid = _supplier_id(h, bid), _catalog_item_id(h, bid)
    p = _purchase(h, bid, sid, iid, qty=10)
    base = f"/v1/businesses/{bid}/trade-purchases/{p['id']}"

    def fresh():
        return client.get(base, headers=h).json()

    def same(resp, *keys):
        f = fresh()
        for k in keys:
            assert resp[k] == f[k], (k, resp[k], f[k])

    pay = client.patch(f"{base}/payment", headers=h, json={"paid_amount": "100"})
    assert pay.status_code == 200, pay.text
    same(pay.json(), "paid_amount", "derived_status")

    arr = client.post(f"{base}/arrive", headers=h, json={"notes": "ok"})
    assert arr.status_code == 200, arr.text
    same(arr.json(), "delivery_status")

    line_id = arr.json()["lines"][0]["id"]
    ver = client.post(
        f"{base}/verify",
        headers=h,
        json={"lines": [{"line_id": line_id, "received_qty": "7", "damaged_qty": "0", "return_qty": "0"}]},
    )
    assert ver.status_code == 200, ver.text
    same(ver.json(), "delivery_status")

    com = client.post(f"{base}/commit-stock", headers=h)
    assert com.status_code == 200, com.text
    same(com.json(), "delivery_status")
    assert com.json()["delivery_status"] == "stock_committed"
    assert abs(_stock(h, bid, iid) - 7.0) < 0.001  # the VERIFIED quantity landed

    can = client.post(f"/v1/businesses/{bid}/trade-purchases/{_purchase(h, bid, sid, iid, qty=3)['id']}/cancel", headers=h)
    if can.status_code == 200:
        assert can.json()["status"] == "cancelled"
