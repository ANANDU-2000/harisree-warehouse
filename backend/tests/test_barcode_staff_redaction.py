"""Barcode lookup must not leak purchase rate / supplier to staff, even via the shared cache."""

import uuid

from app.routers import stock as stock_router
from tests.test_staff_financial_redaction import (
    _catalog_item_id,
    _owner_and_business,
    _staff_headers,
    client,
)


def test_barcode_lookup_staff_redacted_owner_full_cache_safe():
    stock_router._barcode_lookup_cache.clear()
    owner_h, bid = _owner_and_business()
    item_id, sid = _catalog_item_id(owner_h, bid)
    got = client.get(
        f"/v1/businesses/{bid}/catalog-items/{item_id}", headers=owner_h
    )
    assert got.status_code == 200, got.text
    code = got.json()["item_code"]
    assert code
    pr = client.post(
        f"/v1/businesses/{bid}/trade-purchases",
        headers=owner_h,
        json={
            "supplier_id": sid,
            "purchase_date": "2026-05-15",
            "lines": [
                {
                    "catalog_item_id": item_id,
                    "item_name": "SUGAR 50KG",
                    "qty": "10",
                    "unit": "bag",
                    "landing_cost": "2750",
                    "kg_per_unit": "50",
                    "landing_cost_per_kg": "55",
                }
            ],
        },
    )
    assert pr.status_code == 201, pr.text
    staff_h = _staff_headers(owner_h, bid)
    url = f"/v1/businesses/{bid}/stock/barcode/lookup"

    # staff first (populates cache), then owner, then staff again (cache hit)
    s1 = client.get(url, headers=staff_h, params={"code": code})
    assert s1.status_code == 200, s1.text
    o = client.get(url, headers=owner_h, params={"code": code})
    s2 = client.get(url, headers=staff_h, params={"code": code})
    assert o.json()["last_purchase_rate"] is not None
    assert o.json()["supplier_name"]
    for resp in (s1, s2):
        body = resp.json()
        assert body["last_purchase_rate"] is None
        assert body["supplier_name"] is None
