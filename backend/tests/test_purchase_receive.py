"""One-tap Receive: one transaction, and goods already counted or quick-added are not added twice."""

from fastapi.testclient import TestClient

from app.main import app
from tests.test_staff_financial_redaction import _staff_headers
from tests.test_stock_in_hand import Shop

client = TestClient(app)


def _receive(s, bill, qty=None, status=200, h=None, **extra):
    pid, line = bill
    body = {"lines": [{"line_id": line, "received_qty": str(qty)}] if qty is not None else [], **extra}
    r = client.post(f"{s.base}/trade-purchases/{pid}/receive", headers=h or s.h, json=body)
    assert r.status_code == status, r.text
    return r.json()


def _check(s, bill):
    return s.req("GET", f"/trade-purchases/{bill[0]}/receive-check")


def test_one_tap_receive_adds_stock_once():
    s = Shop()
    bill = s.buy(20)
    assert _check(s, bill) == {"counts": [], "quick_adds": []}
    assert _receive(s, bill)["delivery_status"] == "stock_committed"
    _receive(s, bill)
    assert s.now() == (20, 20)


def test_short_delivery_adds_only_what_came():
    s = Shop()
    assert _receive(s, s.buy(20), 15)["delivery_status"] == "stock_committed"
    assert s.now() == (15, 15)


def test_nothing_is_saved_when_receive_fails():
    s = Shop()
    bill = s.buy(20)
    _receive(s, bill, 0, status=400)
    p = s.req("GET", f"/trade-purchases/{bill[0]}")
    assert p["delivery_status"] == "pending" and not p.get("arrived_at")
    assert s.now() == (0, 0)


def test_goods_counted_before_receive_are_not_added_twice():
    s = Shop()
    s.bought(50)
    s.count(47)
    bill = s.buy(20)
    s.count(60)
    ask = _check(s, bill)["counts"]
    assert [float(c["counted_qty"]) for c in ask] == [60]
    _receive(s, bill, counted_included=[s.iid])
    assert s.now() == (70, 60)
    row = s.req("GET", "/stock/physical-counts/summary")["items"][0]
    # 47 after the first count, 20 came, 60 left: 3 + 7 sold, nothing extra.
    assert (row["received"], row["sold"], row["extra"], row["closing"]) == (70, 10, 0, 60)
    s.count(58)
    assert s.now() == (70, 58)


def test_goods_not_in_the_count_are_added_on_top():
    s = Shop()
    s.bought(50)
    bill = s.buy(20)
    s.count(47)
    _receive(s, bill)
    assert s.now() == (70, 67)


def test_no_question_for_a_count_made_before_the_bill():
    s = Shop()
    s.bought(50)
    s.count(47)
    assert _check(s, s.buy(20))["counts"] == []


def test_quick_add_is_replaced_by_the_bill_and_alerts_the_owner():
    s = Shop()
    staff = _staff_headers(s.h, s.bid)
    r = client.post(f"{s.base}/stock/staff-purchases", headers=staff,
                    json={"item_id": s.iid, "qty": "5", "supplier_id": s.sup})
    assert r.status_code == 200, r.text
    note = next(n for n in client.get(f"{s.base}/notifications", headers=s.h).json() if n["kind"] == "quick_add")
    assert f"items={s.iid}&qty=5&supplierId={s.sup}" in str(note)
    assert s.now() == (5, 5)
    bill = s.buy(5)
    s.count(5)
    ask = _check(s, bill)
    assert len(ask["quick_adds"]) == len(ask["counts"]) == 1 and ask["quick_adds"][0]["same_supplier"]
    _receive(s, bill, quick_add_ids=[ask["quick_adds"][0]["id"]], counted_included=[s.iid])
    assert s.now() == (5, 5)
    assert s.req("GET", "/stock/physical-counts/summary")["items"][0]["received"] == 5


def test_staff_receive_full_adds_stock_short_waits_for_owner():
    s = Shop()
    staff = _staff_headers(s.h, s.bid)
    assert _receive(s, s.buy(10), h=staff)["delivery_status"] == "stock_committed"
    bill = s.buy(12)
    assert _receive(s, bill, 8, h=staff)["delivery_status"] == "partial"
    assert s.now() == (10, 10)
    done = _receive(s, bill, 8)
    assert done["delivery_status"] == "stock_committed" and float(done["lines"][0]["received_qty"]) == 8
    assert s.now() == (18, 18)


def test_last_price_is_still_known_after_the_goods_are_received():
    s = Shop()
    bill = s.buy(20)
    before = s.req("GET", f"/trade-purchases/last-defaults?catalog_item_id={s.iid}")
    _receive(s, bill)
    after = s.req("GET", f"/trade-purchases/last-defaults?catalog_item_id={s.iid}")
    assert before["source"] != "none"
    assert after["purchase_rate"] == before["purchase_rate"]
