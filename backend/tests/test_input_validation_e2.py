"""E2: form inputs the UI can send must be rejected cleanly (4xx), never 5xx or silently stored."""

import uuid

import pytest

from tests.test_staff_financial_redaction import _catalog_item_id, _owner_and_business, client


@pytest.fixture(scope="module")
def ctx():
    h, bid = _owner_and_business()
    item_id, sid = _catalog_item_id(h, bid)
    return h, bid, item_id, sid


_n = [1000]


def _line(item_id, **kw):
    _n[0] += 13  # distinct qty each call so the duplicate detector never fires
    d = {
        "catalog_item_id": item_id,
        "item_name": "SUGAR 50KG",
        "qty": str(_n[0]),
        "unit": "bag",
        "landing_cost": "2750",
        "kg_per_unit": "50",
        "landing_cost_per_kg": "55",
    }
    d.update(kw)
    return d


def _post(ctx, line=None, **top):
    h, bid, item_id, sid = ctx
    body = {"supplier_id": sid, "purchase_date": "2026-05-15", "lines": [line or _line(item_id)]}
    body.update(top)
    return client.post(f"/v1/businesses/{bid}/trade-purchases", headers=h, json=body)


# ---- cross-business references (security) ----
def test_purchase_rejects_supplier_from_another_business(ctx):
    h, bid, item_id, _ = ctx
    oh, obid = _owner_and_business()
    _, other_sid = _catalog_item_id(oh, obid)
    r = _post(ctx, supplier_id=other_sid)
    assert r.status_code in (400, 404, 422), r.text


def test_purchase_rejects_catalog_item_from_another_business(ctx):
    oh, obid = _owner_and_business()
    other_item, _ = _catalog_item_id(oh, obid)
    r = _post(ctx, line=_line(other_item))
    assert r.status_code in (400, 404, 422), r.text


def test_purchase_rejects_unknown_catalog_item(ctx):
    r = _post(ctx, line=_line(str(uuid.uuid4())))
    assert r.status_code in (400, 404, 422), r.text


def test_purchase_rejects_broker_from_another_business(ctx):
    oh, obid = _owner_and_business()
    b = client.post(f"/v1/businesses/{obid}/brokers", headers=oh, json={"name": f"B{uuid.uuid4().hex[:5]}"})
    assert b.status_code in (200, 201), b.text
    r = _post(ctx, broker_id=b.json()["id"])
    assert r.status_code in (400, 404, 422), r.text


# ---- numeric bounds: never a 500 ----
@pytest.mark.parametrize(
    "kw",
    [
        {"qty": "1e30"},
        {"qty": "1000000000000"},
        {"landing_cost": "99999999999999999999"},
        {"landing_cost": "1e30"},
        {"qty": "999999999", "landing_cost": "99999999999"},  # product overflows total
    ],
)
def test_purchase_numeric_extremes_are_422_not_500(ctx, kw):
    r = _post(ctx, line=_line(ctx[2], **kw))
    assert r.status_code == 422, f"{kw}: {r.status_code} {r.text[:120]}"


def test_purchase_header_percent_bounds(ctx):
    assert _post(ctx, discount="150").status_code == 422
    assert _post(ctx, commission_percent="500").status_code == 422


@pytest.mark.parametrize("d", ["2099-01-01", "1900-01-01"])
def test_purchase_date_must_be_sane(ctx, d):
    assert _post(ctx, purchase_date=d).status_code == 422


# ---- text fields ----
def test_nul_character_is_rejected_in_names(ctx):
    h, bid, _item, _sid = ctx
    base = f"/v1/businesses/{bid}"
    bad = "ab\u0000cd"
    assert client.post(f"{base}/suppliers", headers=h, json={"name": bad, "phone": "9876501234"}).status_code == 422
    assert client.post(f"{base}/item-categories", headers=h, json={"name": bad}).status_code == 422


def test_whitespace_only_category_name_is_rejected(ctx):
    h, bid, _item, _sid = ctx
    r = client.post(f"/v1/businesses/{bid}/item-categories", headers=h, json={"name": "   "})
    assert r.status_code == 422, r.text


def test_malayalam_and_emoji_names_still_work(ctx):
    h, bid, _item, _sid = ctx
    for nm in ["അരി സപ്ലയർ", "Rice 🍚"]:
        r = client.post(f"/v1/businesses/{bid}/item-categories", headers=h, json={"name": nm})
        assert r.status_code == 201, r.text
        assert r.json()["name"] == nm


def test_item_reorder_level_bounds(ctx):
    h, bid, item_id, _sid = ctx
    for rl in (-5, 10**15):
        r = client.patch(
            f"/v1/businesses/{bid}/catalog-items/{item_id}", headers=h, json={"reorder_level": rl}
        )
        assert r.status_code == 422, f"reorder_level={rl}: {r.status_code}"
    ok = client.patch(
        f"/v1/businesses/{bid}/catalog-items/{item_id}", headers=h, json={"reorder_level": 25}
    )
    assert ok.status_code == 200, ok.text
