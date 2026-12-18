"""E3c: line tax_mode must decide whether GST is added on top of the entered amount.

exclusive: entered amount is pre-GST -> total = amount * (1 + tax)
inclusive: entered amount already includes GST -> total = amount
none:      no GST -> total = amount
The Flutter wizard shows exactly these totals ('Incl GST' chip); the server used to add tax in every mode."""

from decimal import Decimal as D

import pytest

from tests.test_staff_financial_redaction import _owner_and_business, client


@pytest.mark.parametrize(
    "mode,qty,expected",
    [("exclusive", 100, "5250.00"), ("inclusive", 110, "5500.00"), ("none", 120, "6000.00")],
)
def test_line_total_respects_tax_mode(mode, qty, expected):
    h, bid = _owner_and_business()
    base = f"/v1/businesses/{bid}"
    cid = client.post(f"{base}/item-categories", headers=h, json={"name": "G"}).json()["id"]
    tid = client.get(f"{base}/item-categories/{cid}/category-types", headers=h).json()[0]["id"]
    sup = client.post(f"{base}/suppliers", headers=h, json={"name": "S", "phone": "9876501234"}).json()["id"]
    item = client.post(
        f"{base}/catalog-items",
        headers=h,
        json={"category_id": cid, "type_id": tid, "name": "SUGAR", "default_unit": "kg"},
    ).json()["id"]
    r = client.post(
        f"{base}/trade-purchases",
        headers=h,
        json={
            "supplier_id": sup,
            "purchase_date": "2026-05-10",
            "lines": [
                {
                    "catalog_item_id": item,
                    "item_name": "SUGAR",
                    "qty": str(qty),
                    "unit": "kg",
                    "landing_cost": "50",
                    "tax_percent": "5",
                    "tax_mode": mode,
                }
            ],
        },
    )
    assert r.status_code == 201, r.text
    p = r.json()
    assert D(str(p["total_amount"])) == D(expected), (mode, p["total_amount"])
    assert D(str(p["lines"][0]["line_total"])) == D(expected), (mode, p["lines"][0]["line_total"])
