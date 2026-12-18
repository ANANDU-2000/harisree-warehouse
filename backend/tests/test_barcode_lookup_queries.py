"""barcode lookup resolves the item with ONE catalog query (barcode OR item_code)."""

from sqlalchemy import event

from app.database import engine
from app.routers import stock as stock_router
from tests.test_staff_financial_redaction import (
    _catalog_item_id,
    _owner_and_business,
    client,
)


def _catalog_selects(fn):
    seen: list[str] = []

    def before(conn, cursor, statement, params, context, executemany):
        s = statement.lower()
        if s.lstrip().startswith("select") and "from catalog_items" in s:
            seen.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", before)
    try:
        fn()
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", before)
    return seen


def test_lookup_by_item_code_uses_single_catalog_query():
    stock_router._barcode_lookup_cache.clear()
    owner_h, bid = _owner_and_business()
    item_id, _ = _catalog_item_id(owner_h, bid)
    code = client.get(
        f"/v1/businesses/{bid}/catalog-items/{item_id}", headers=owner_h
    ).json()["item_code"]
    url = f"/v1/businesses/{bid}/stock/barcode/lookup"
    stock_router._barcode_lookup_cache.clear()

    out = {}

    def call():
        out["r"] = client.get(url, headers=owner_h, params={"code": code})

    selects = _catalog_selects(call)
    assert out["r"].status_code == 200, out["r"].text
    assert out["r"].json()["id"] == item_id
    assert len(selects) == 1, selects
    assert client.get(url, headers=owner_h, params={"code": "NOPE-000"}).status_code == 404
