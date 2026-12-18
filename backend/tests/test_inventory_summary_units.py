"""E3: on-hand unit buckets (Home 'Warehouse' card) must put tins/boxes in their own buckets.

Count items are stored with stock_unit 'PCS' but default_unit 'tin'/'box'; the summary used to
bucket by stock_unit only, so they were reported as kg."""

import uuid

from tests.test_staff_financial_redaction import _owner_and_business, client


def _deliver(base, h, pid):
    client.post(f"{base}/trade-purchases/{pid}/arrive", headers=h, json={})
    det = client.get(f"{base}/trade-purchases/{pid}", headers=h).json()
    vl = [{"line_id": ln["id"], "received_qty": str(ln["qty"]), "damaged_qty": "0"} for ln in det["lines"]]
    assert client.post(f"{base}/trade-purchases/{pid}/verify", headers=h, json={"lines": vl}).status_code == 200
    assert client.post(f"{base}/trade-purchases/{pid}/commit-stock", headers=h, json={}).status_code == 200


def test_inventory_summary_buckets_tins_and_boxes_separately():
    h, bid = _owner_and_business()
    base = f"/v1/businesses/{bid}"
    cid = client.post(f"{base}/item-categories", headers=h, json={"name": "G"}).json()["id"]
    tid = client.get(f"{base}/item-categories/{cid}/category-types", headers=h).json()[0]["id"]
    sup = client.post(f"{base}/suppliers", headers=h, json={"name": "S", "phone": "9876501234"}).json()["id"]

    def item(name, unit, **extra):
        r = client.post(
            f"{base}/catalog-items",
            headers=h,
            json={"category_id": cid, "type_id": tid, "name": name, "default_unit": unit, **extra},
        )
        assert r.status_code == 201, r.text
        return r.json()["id"]

    rice = item("RICE 50KG", "bag", default_kg_per_bag=50)
    dal = item("DAL", "kg")
    oil = item("OIL TIN", "tin", default_weight_per_tin=15)
    soap = item("SOAP BOX", "box", default_items_per_box=12)
    buys = [
        (rice, "RICE 50KG", "10", "bag", {"kg_per_unit": "50", "landing_cost_per_kg": "55", "landing_cost": "2750"}),
        (dal, "DAL", "120.5", "kg", {"landing_cost": "90.25"}),
        (oil, "OIL TIN", "7", "tin", {"landing_cost": "1800"}),
        (soap, "SOAP BOX", "3", "box", {"landing_cost": "600.50"}),
    ]
    for i, (iid, nm, qty, unit, extra) in enumerate(buys):
        r = client.post(
            f"{base}/trade-purchases",
            headers=h,
            json={
                "supplier_id": sup,
                "purchase_date": f"2026-05-{10 + i:02d}",
                "lines": [{"catalog_item_id": iid, "item_name": nm, "qty": qty, "unit": unit, **extra}],
            },
        )
        assert r.status_code == 201, r.text
        _deliver(base, h, r.json()["id"])

    s = client.get(f"{base}/stock/inventory-summary", headers=h).json()
    assert s["bags"] == 10
    assert s["tins"] == 7, s
    assert s["boxes"] == 3, s
    assert s["kg"] == 120.5, s  # only the kg item; tins/boxes must not leak into kg
    assert s["item_count"] == 4
