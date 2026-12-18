"""E2b regression guard: business A can never read or change business B's records
by putting B's ids in a path or body."""

import pytest

from tests.test_staff_financial_redaction import _catalog_item_id, _owner_and_business, client


@pytest.fixture(scope="module")
def two():
    ah, abid = _owner_and_business()
    bh, bbid = _owner_and_business()
    item, sup = _catalog_item_id(bh, bbid)
    pur = client.post(
        f"/v1/businesses/{bbid}/trade-purchases",
        headers=bh,
        json={
            "supplier_id": sup,
            "purchase_date": "2026-05-15",
            "lines": [
                {
                    "catalog_item_id": item,
                    "item_name": "SUGAR 50KG",
                    "qty": "10",
                    "unit": "bag",
                    "landing_cost": "2750",
                    "kg_per_unit": "50",
                    "landing_cost_per_kg": "55",
                }
            ],
        },
    ).json()["id"]
    return ah, abid, bh, bbid, item, sup, pur


def _b_state(two):
    _, _, bh, bbid, item, sup, pur = two
    return (
        client.get(f"/v1/businesses/{bbid}/catalog-items/{item}", headers=bh).text,
        client.get(f"/v1/businesses/{bbid}/trade-purchases/{pur}", headers=bh).text,
        client.get(f"/v1/businesses/{bbid}/suppliers/{sup}", headers=bh).text,
    )


def test_reads_of_foreign_records_are_404(two):
    ah, abid, _bh, _bbid, item, sup, pur = two
    for path in (
        f"catalog-items/{item}",
        f"trade-purchases/{pur}",
        f"suppliers/{sup}",
    ):
        r = client.get(f"/v1/businesses/{abid}/{path}", headers=ah)
        assert r.status_code == 404, f"{path}: {r.status_code}"


def test_writes_to_foreign_records_are_rejected_and_change_nothing(two):
    ah, abid, _bh, _bbid, item, sup, pur = two
    before = _b_state(two)
    base = f"/v1/businesses/{abid}"
    attempts = [
        client.patch(f"{base}/catalog-items/{item}", headers=ah, json={"name": "HACKED"}),
        client.delete(f"{base}/catalog-items/{item}", headers=ah),
        client.patch(f"{base}/suppliers/{sup}", headers=ah, json={"name": "HACKED"}),
        client.delete(f"{base}/suppliers/{sup}", headers=ah),
        client.delete(f"{base}/trade-purchases/{pur}", headers=ah),
        client.post(f"{base}/trade-purchases/{pur}/cancel", headers=ah, json={}),
        client.post(f"{base}/trade-purchases/{pur}/arrive", headers=ah, json={}),
        client.patch(f"{base}/catalog-items/{item}/barcode", headers=ah, json={"barcode": "123456789"}),
    ]
    for r in attempts:
        assert 400 <= r.status_code < 500, f"{r.request.method} {r.request.url.path}: {r.status_code}"
    assert _b_state(two) == before


def test_bulk_endpoints_ignore_foreign_item_ids(two):
    ah, abid, _bh, _bbid, item, _sup, _pur = two
    before = _b_state(two)
    base = f"/v1/businesses/{abid}"
    client.post(f"{base}/catalog/items/bulk-archive", headers=ah, json={"item_ids": [item]})
    client.patch(f"{base}/catalog/items/bulk-reorder", headers=ah, json={"item_ids": [item], "reorder_level": 99})
    lab = client.post(f"{base}/stock/barcode/batch", headers=ah, json={"item_ids": [item]})
    assert lab.status_code == 200 and lab.json()["labels"] == []
    assert _b_state(two) == before
