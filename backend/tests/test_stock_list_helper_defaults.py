"""U8 regression: /stock/search and /stock/list/compact must not 500.

_list_stock_page is a plain helper, not a route. Its Query(...) defaults were only
resolved to plain values when FastAPI injected them for a route handler; called
directly (as search_stock and list_stock_compact do, omitting several params),
the unresolved Query object leaked through and crashed (and, for bool flags, was
always truthy regardless of the intended default).
"""

from tests.test_staff_financial_redaction import client, _owner_and_business, _catalog_item_id


def test_stock_search_and_compact_and_summary_do_not_500():
    h, bid = _owner_and_business()
    item_id, _sid = _catalog_item_id(h, bid)

    r = client.get(f"/v1/businesses/{bid}/stock/list/compact", headers=h)
    assert r.status_code == 200, r.text

    r = client.get(f"/v1/businesses/{bid}/stock/search", headers=h, params={"q": "test"})
    assert r.status_code == 200, r.text

    r = client.get(f"/v1/businesses/{bid}/stock/item/{item_id}/summary", headers=h)
    assert r.status_code == 200, r.text


def test_stock_search_unit_filter_defaults_are_inert():
    """A /search call omitting missing_barcode/reorder_only must not silently
    apply those filters (previously an unresolved Query object was truthy)."""
    h, bid = _owner_and_business()
    all_items = client.get(
        f"/v1/businesses/{bid}/stock/list", headers=h, params={"per_page": 2000}
    ).json()["items"]
    searched = client.get(
        f"/v1/businesses/{bid}/stock/search", headers=h, params={"per_page": 2000}
    ).json()["items"]
    assert len(searched) == len(all_items)
