"""E5: deleting a purchase must tell the other open sessions (purchase + stock changed)."""

from app.routers import trade_purchases as tp_router
from tests.test_staff_financial_redaction import _catalog_item_id, _owner_and_business, client


def test_delete_purchase_publishes_purchase_and_stock_events(monkeypatch):
    h, bid = _owner_and_business()
    item, sup = _catalog_item_id(h, bid)
    base = f"/v1/businesses/{bid}"
    p = client.post(
        f"{base}/trade-purchases",
        headers=h,
        json={
            "supplier_id": sup,
            "purchase_date": "2026-05-10",
            "lines": [{"catalog_item_id": item, "item_name": "X", "qty": "5", "unit": "kg", "landing_cost": "10"}],
        },
    ).json()

    seen = []
    monkeypatch.setattr(
        tp_router, "publish_business_event", lambda b, t, payload=None: seen.append((str(b), t, payload or {}))
    )
    assert client.delete(f"{base}/trade-purchases/{p['id']}", headers=h).status_code == 204

    types = [t for _, t, _ in seen]
    assert "purchase.changed" in types, seen
    assert "stock.changed" in types, seen
    stock = next(pl for _, t, pl in seen if t == "stock.changed")
    assert stock["item_id"] == item


def test_delete_missing_purchase_publishes_nothing(monkeypatch):
    import uuid

    h, bid = _owner_and_business()
    seen = []
    monkeypatch.setattr(tp_router, "publish_business_event", lambda *a, **k: seen.append(a))
    r = client.delete(f"/v1/businesses/{bid}/trade-purchases/{uuid.uuid4()}", headers=h)
    assert r.status_code == 404
    assert seen == []
