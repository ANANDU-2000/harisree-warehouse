import uuid

from fastapi.testclient import TestClient

from app.main import app
from tests.test_staff_financial_redaction import _owner_and_business, _staff_headers

client = TestClient(app)


def _call(h, bid, name, args):
    return client.post(f"/v1/businesses/{bid}/agent/tools/{name}/call", headers=h, json={"args": args})


def _setup():
    from tests.test_trade_purchases import _catalog_item_id, _supplier_id

    h, bid = _owner_and_business()
    sup = f"Sup{uuid.uuid4().hex[:6]}"
    _supplier_id(h, bid, name=sup)
    item = f"Item{uuid.uuid4().hex[:6]}"
    _catalog_item_id(h, bid, name=item)
    return h, bid, sup, item


def test_purchase_by_names_needs_confirm_then_saves():
    h, bid, sup, item = _setup()
    before = client.get(f"/v1/businesses/{bid}/trade-purchases", headers=h).json()
    args = {"supplier": sup, "lines": [{"item": item, "qty": 5, "rate": 40, "unit": "kg"}]}
    p = _call(h, bid, "create_purchase", args)
    assert p.status_code == 200, p.text
    assert p.json()["status"] == "needs_confirm"
    assert item in p.json()["summary"]
    mid = client.get(f"/v1/businesses/{bid}/trade-purchases", headers=h).json()
    assert len(mid) == len(before)  # nothing saved before confirm
    c = client.post(f"/v1/businesses/{bid}/agent/confirm", headers=h, json={"confirm_token": p.json()["confirm_token"]})
    assert c.status_code == 200, c.text
    after = client.get(f"/v1/businesses/{bid}/trade-purchases", headers=h).json()
    assert len(after) == len(before) + 1


def test_unknown_supplier_or_item_is_a_clear_error():
    h, bid, sup, item = _setup()
    r = _call(h, bid, "create_purchase", {"supplier": "zzqq nosuch", "lines": [{"item": item, "qty": 1, "rate": 1, "unit": "kg"}]})
    assert r.status_code in (200, 400, 422)
    assert r.json().get("status") != "needs_confirm"
    r = _call(h, bid, "record_physical_count", {"item_id": "zzqq nosuch", "counted_qty": 3})
    assert r.json().get("status") != "needs_confirm"


def test_count_by_name_and_item_create_rules():
    h, bid, sup, item = _setup()
    r = _call(h, bid, "record_physical_count", {"item_id": item, "counted_qty": 7})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "needs_confirm"
    # a new item needs a category
    r = _call(h, bid, "create_item", {"name": "Brand New Thing", "unit": "kg"})
    assert r.json().get("status") != "needs_confirm"
    # a bag item needs its weight
    r = _call(h, bid, "create_item", {"name": "Odd Grain", "unit": "bag", "category": "x"})
    assert r.json().get("status") != "needs_confirm"


def test_staff_without_permission_cannot_write():
    h, bid, sup, item = _setup()
    staff = _staff_headers(h, bid)
    base = f"/v1/businesses/{bid}/agent"
    names = {t["name"] for t in client.get(f"{base}/tools", headers=staff).json()}
    for n in ("create_purchase", "record_physical_count"):
        if n not in names:
            continue
        r = _call(staff, bid, n, {"supplier": sup, "lines": [{"item": item, "qty": 1, "rate": 1, "unit": "kg"}]} if n == "create_purchase" else {"item_id": item, "counted_qty": 1})
        assert r.status_code in (200, 403)
        if r.status_code == 200:
            assert r.json().get("status") in ("needs_confirm", "error", None)


def test_alerts_endpoint_shape_and_low_stock_tool():
    h, bid, sup, item = _setup()
    r = client.get(f"/v1/businesses/{bid}/agent/alerts", headers=h)
    assert r.status_code == 200, r.text
    d = r.json()
    assert {"count", "out_of_stock", "items"} <= set(d["low_stock"])
    assert isinstance(d["notifications"], list)
    assert _call(h, bid, "low_stock", {}).status_code == 200
    assert _call(h, bid, "recent_purchases", {}).status_code == 200
    other_h, _ = _owner_and_business()
    assert client.get(f"/v1/businesses/{bid}/agent/alerts", headers=other_h).status_code == 403


def _stock_of(h, bid, item_id):
    r = client.get(f"/v1/businesses/{bid}/stock/{item_id}", headers=h)
    assert r.status_code == 200, r.text
    return float(r.json()["current_stock"])


def test_adjust_stock_adds_only_after_confirm_and_blocks_negative():
    from tests.test_staff_financial_redaction import _catalog_item_id

    h, bid = _owner_and_business()
    item_id = _catalog_item_id(h, bid)[0]
    base = f"/v1/businesses/{bid}/agent"
    before = _stock_of(h, bid, item_id)
    p = _call(h, bid, "adjust_stock", {"item_id": item_id, "change": 20})
    assert p.status_code == 200, p.text
    assert p.json()["status"] == "needs_confirm"
    assert "changes real stock" in p.json()["summary"]
    assert _stock_of(h, bid, item_id) == before  # nothing changed yet
    c = client.post(f"{base}/confirm", headers=h, json={"confirm_token": p.json()["confirm_token"]})
    assert c.status_code == 200, c.text
    assert _stock_of(h, bid, item_id) == before + 20
    # cannot remove more than is there
    r = _call(h, bid, "adjust_stock", {"item_id": item_id, "change": -1000})
    assert r.json().get("status") != "needs_confirm"
    # a stale confirmation is refused rather than overwriting a newer number
    p2 = _call(h, bid, "adjust_stock", {"item_id": item_id, "change": 1}).json()
    p3 = _call(h, bid, "adjust_stock", {"item_id": item_id, "change": 2}).json()
    assert client.post(f"{base}/confirm", headers=h, json={"confirm_token": p3["confirm_token"]}).status_code == 200
    assert client.post(f"{base}/confirm", headers=h, json={"confirm_token": p2["confirm_token"]}).status_code in (400, 409, 422)
    assert _stock_of(h, bid, item_id) == before + 22
