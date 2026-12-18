"""B1d: Home 'Purchases' for a period must count purchases by purchase_date, including ones
still waiting for delivery; 'Pending delivery' is not period-limited."""

from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.main import app
from tests.test_staff_financial_redaction import _owner_and_business
from tests.test_trade_purchases import _catalog_item_id, _line_body, _supplier_id

client = TestClient(app)


_REUSE: dict = {}


def _create(h, bid, d, qty=10):
    if bid not in _REUSE:
        _REUSE[bid] = (_supplier_id(h, bid), _catalog_item_id(h, bid))
    sid, iid = _REUSE[bid]
    r = client.post(
        f"/v1/businesses/{bid}/trade-purchases",
        headers=h,
        json={"purchase_date": d.isoformat(), "supplier_id": sid, "lines": [{**_line_body(iid), "qty": qty}]},
    )
    assert r.status_code == 201, r.text
    return r.json()


def _overview(h, bid, d_from, d_to):
    r = client.get(
        f"/v1/businesses/{bid}/reports/home-overview",
        headers=h,
        params={"from": d_from.isoformat(), "to": d_to.isoformat()},
    )
    assert r.status_code == 200, r.text
    return r.json()


def test_pending_purchase_dated_today_counts_in_this_month():
    h, bid = _owner_and_business()
    today = date.today()
    _create(h, bid, today)
    s = _overview(h, bid, today.replace(day=1), today)["summary"]
    assert s["deals"] == 1 and s["total_purchase"] == 1000.0
    assert s["pending_delivery_count"] == 1


def test_old_pending_purchase_is_pending_but_not_a_purchase_of_this_month():
    """The Home 'Purchases 0 / Pending delivery N' pairing: purchases are filtered by
    purchase_date, the delivery pipeline is not. Both are correct for an old open order."""
    h, bid = _owner_and_business()
    today = date.today()
    _create(h, bid, today.replace(day=1) - timedelta(days=40))
    month = _overview(h, bid, today.replace(day=1), today)["summary"]
    assert month["deals"] == 0 and month["total_purchase"] == 0
    pipe = client.get(f"/v1/businesses/{bid}/trade-purchases/delivery-pipeline", headers=h).json()
    # 40 days old and still undelivered: Stale (clean-up list), not live pending work (B4)
    assert pipe["pending"] == 0 and pipe["stale"] == 1
    assert float(pipe["total_pending_amount"]) == 0 and float(pipe["total_stale_amount"]) > 0
    wide = _overview(h, bid, today - timedelta(days=120), today)["summary"]
    assert wide["deals"] == 1


def test_stale_after_30_days_is_separate_and_cancel_clears_it():
    h, bid = _owner_and_business()
    today = date.today()
    fresh = _create(h, bid, today)
    old = _create(h, bid, today - timedelta(days=31), qty=11)
    borderline = _create(h, bid, today - timedelta(days=30), qty=12)
    pipe = client.get(f"/v1/businesses/{bid}/trade-purchases/delivery-pipeline", headers=h).json()
    assert pipe["pending"] == 2 and pipe["stale"] == 1  # today and exactly 30 days are still pending
    assert float(pipe["total_pending_amount"]) > 0 and float(pipe["total_stale_amount"]) > 0
    summary = _overview(h, bid, today - timedelta(days=120), today)["summary"]
    assert summary["pending_delivery_count"] == pipe["pending"]  # one definition everywhere

    r = client.post(f"/v1/businesses/{bid}/trade-purchases/{old['id']}/cancel", headers=h)
    assert r.status_code == 200, r.text
    after = client.get(f"/v1/businesses/{bid}/trade-purchases/delivery-pipeline", headers=h).json()
    assert after["stale"] == 0 and float(after["total_stale_amount"]) == 0 and after["pending"] == 2
    assert fresh["id"] != borderline["id"]


def test_stock_screen_uses_the_same_stale_rule_as_home():
    """B4c: Stock 'pending truck' and per-item pending quantity ignore stale bills, like Home."""
    h, bid = _owner_and_business()
    today = date.today()
    _create(h, bid, today - timedelta(days=45), qty=7)  # stale
    sid, iid = _REUSE[bid]
    pipe = client.get(f"/v1/businesses/{bid}/trade-purchases/delivery-pipeline", headers=h).json()
    assert pipe["pending"] == 0 and pipe["stale"] == 1

    counts = client.get(f"/v1/businesses/{bid}/stock/delivery-indicator-counts", headers=h).json()
    assert counts["pending"] == 0, counts
    row = next(r for r in client.get(f"/v1/businesses/{bid}/stock/list", headers=h, params={"per_page": 50}).json()["items"] if r["id"] == iid)
    assert not row.get("has_pending_order") and not row.get("pending_delivery_qty")

    _create(h, bid, today, qty=3)  # a live one shows up everywhere
    counts = client.get(f"/v1/businesses/{bid}/stock/delivery-indicator-counts", headers=h).json()
    pipe = client.get(f"/v1/businesses/{bid}/trade-purchases/delivery-pipeline", headers=h).json()
    assert counts["pending"] == pipe["pending"] == 1
    row = next(r for r in client.get(f"/v1/businesses/{bid}/stock/list", headers=h, params={"per_page": 50}).json()["items"] if r["id"] == iid)
    assert row["has_pending_order"] is True
