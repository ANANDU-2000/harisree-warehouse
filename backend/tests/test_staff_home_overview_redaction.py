"""Staff must not receive money fields from home-overview or supplier autofill (E1-S4)."""

import pytest

from tests.test_staff_financial_redaction import (
    _catalog_item_id,
    _owner_and_business,
    _staff_headers,
    client,
)

FORBIDDEN = {
    "amount", "total_purchase", "total_profit", "total_selling", "total_landing",
    "total_landing_gross", "avg_landing", "profit_percent", "margin_pct",
    "supplier_name", "billty_rate", "delivered_rate", "freight_amount",
    "commission_money", "commission_percent", "total_pending_amount", "rate",
    "landing_cost", "selling_cost",
}
RANGE = {"from": "2026-05-01", "to": "2026-05-31"}


def _keys(o, acc):
    if isinstance(o, dict):
        for k, v in o.items():
            acc.add(k)
            _keys(v, acc)
    elif isinstance(o, list):
        for v in o:
            _keys(v, acc)
    return acc


@pytest.fixture(scope="module")
def world():
    h, bid = _owner_and_business()
    item_id, sid = _catalog_item_id(h, bid)
    pr = client.post(
        f"/v1/businesses/{bid}/trade-purchases",
        headers=h,
        json={
            "supplier_id": sid,
            "purchase_date": "2026-05-15",
            "delivered_rate": "55",
            "lines": [
                {
                    "catalog_item_id": item_id,
                    "item_name": "SUGAR 50KG",
                    "qty": "10",
                    "unit": "bag",
                    "landing_cost": "2750",
                    "selling_cost": "3000",
                    "kg_per_unit": "50",
                    "landing_cost_per_kg": "55",
                }
            ],
        },
    )
    assert pr.status_code == 201, pr.text
    return h, _staff_headers(h, bid), bid, sid


@pytest.mark.parametrize("extra", [{}, {"shell_bundle": "true", "compact": "true"}])
def test_home_overview_staff_has_no_money_owner_unchanged(world, extra):
    owner_h, staff_h, bid, _ = world
    url = f"/v1/businesses/{bid}/reports/home-overview"
    # owner first so the shared cache holds the full payload
    o = client.get(url, headers=owner_h, params={**RANGE, **extra})
    assert o.status_code == 200
    assert "total_profit" in _keys(o.json(), set())
    s = client.get(url, headers=staff_h, params={**RANGE, **extra})
    assert s.status_code == 200
    leaked = _keys(s.json(), set()) & FORBIDDEN
    assert not leaked, f"staff received money fields: {sorted(leaked)}"
    assert "pending_delivery_count" in s.json()["summary"]


def test_autofill_staff_has_no_rates(world):
    owner_h, staff_h, bid, sid = world
    url = f"/v1/businesses/{bid}/reports/trade-last-supplier-autofill"
    s = client.get(url, headers=staff_h, params={"supplier_id": sid})
    assert s.status_code == 200
    leaked = _keys(s.json(), set()) & FORBIDDEN
    assert not leaked, sorted(leaked)
    o = client.get(url, headers=owner_h, params={"supplier_id": sid})
    assert "delivered_rate" in o.json()


def test_activity_feed_staff_has_no_amounts_owner_keeps_them(world):
    owner_h, staff_h, bid, _ = world
    url = f"/v1/businesses/{bid}/reports/activity-feed"
    params = {**RANGE, "limit": 20}
    s = client.get(url, headers=staff_h, params=params)
    assert s.status_code == 200
    assert not (_keys(s.json(), set()) & FORBIDDEN)
    o = client.get(url, headers=owner_h, params=params)
    assert "amount" in _keys(o.json(), set())
