"""D4a: delta feed of the barcode index (identity only) for offline lookup."""

import time
import uuid

from tests.test_staff_financial_redaction import (
    _owner_and_business,
    _staff_headers,
    client,
)


def _cat_type(h, bid):
    cid = client.post(
        f"/v1/businesses/{bid}/item-categories", headers=h,
        json={"name": f"Cat {uuid.uuid4().hex[:6]}"},
    ).json()["id"]
    tid = client.get(
        f"/v1/businesses/{bid}/item-categories/{cid}/category-types", headers=h
    ).json()[0]["id"]
    return cid, tid


def _item(h, bid, cid, tid, name):
    r = client.post(
        f"/v1/businesses/{bid}/catalog-items", headers=h,
        json={"category_id": cid, "type_id": tid, "name": name, "default_unit": "kg"},
    )
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _index(h, bid, **params):
    r = client.get(f"/v1/businesses/{bid}/stock/barcode/index", headers=h, params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _drain(h, bid, limit=2):
    """Follow next_cursor until done; return (items, deleted_ids, pages)."""
    items, deleted, pages, cur = [], [], 0, {}
    while True:
        body = _index(h, bid, limit=limit, **cur)
        pages += 1
        items += body["items"]
        deleted += body["deleted_ids"]
        if not body["has_more"]:
            return items, deleted, pages, body
        cur = {"since": body["next_since"], "after_id": body["next_after_id"]}


def test_full_sync_pages_return_every_active_item_once():
    h, bid = _owner_and_business()
    cid, tid = _cat_type(h, bid)
    ids = {_item(h, bid, cid, tid, f"IDX ITEM {i}") for i in range(5)}
    items, deleted, pages, _ = _drain(h, bid, limit=2)
    got = [i["id"] for i in items]
    assert ids <= set(got)
    assert len(got) == len(set(got)), "an item was returned twice across pages"
    assert pages >= 3
    row = next(i for i in items if i["id"] in ids)
    assert set(row) >= {"id", "name", "item_code", "barcode", "unit", "updated_at"}
    assert "last_purchase_rate" not in row and "supplier_name" not in row


def test_delta_returns_only_changes_after_cursor():
    h, bid = _owner_and_business()
    cid, tid = _cat_type(h, bid)
    a = _item(h, bid, cid, tid, "DELTA A")
    _item(h, bid, cid, tid, "DELTA B")
    _, _, _, last = _drain(h, bid, limit=50)
    since, after = last["next_since"], last["next_after_id"]
    assert since

    time.sleep(0.05)
    r = client.patch(
        f"/v1/businesses/{bid}/catalog-items/{a}", headers=h, json={"name": "DELTA A RENAMED"}
    )
    assert r.status_code == 200, r.text
    body = _index(h, bid, since=since, after_id=after)
    assert [i["name"] for i in body["items"]] == ["DELTA A RENAMED"]


def test_hard_delete_is_detectable_through_total_active():
    h, bid = _owner_and_business()
    cid, tid = _cat_type(h, bid)
    _item(h, bid, cid, tid, "KEEP")
    gone = _item(h, bid, cid, tid, "GONE")
    items, _, _, last = _drain(h, bid, limit=50)
    assert last["total_active"] == len(items)
    since, after = last["next_since"], last["next_after_id"]
    d = client.delete(f"/v1/businesses/{bid}/catalog-items/{gone}", headers=h)
    assert d.status_code == 204, d.text
    body = _index(h, bid, since=since, after_id=after)
    assert body["items"] == []
    # The feed cannot name a hard-deleted row, but the count drifts, which tells
    # the client to resync fully.
    assert body["total_active"] == len(items) - 1


def test_staff_can_sync_and_other_business_is_isolated():
    h, bid = _owner_and_business()
    cid, tid = _cat_type(h, bid)
    _item(h, bid, cid, tid, "MINE")
    staff_h = _staff_headers(h, bid)
    items, _, _, _ = _drain(staff_h, bid, limit=50)
    assert any(i["name"] == "MINE" for i in items)

    other_h, other_bid = _owner_and_business()
    other_items, _, _, _ = _drain(other_h, other_bid, limit=50)
    assert all(i["name"] != "MINE" for i in other_items)
    r = client.get(f"/v1/businesses/{bid}/stock/barcode/index", headers=other_h)
    assert r.status_code in (403, 404)


def test_archived_item_is_reported_in_deleted_ids():
    h, bid = _owner_and_business()
    cid, tid = _cat_type(h, bid)
    keep = _item(h, bid, cid, tid, "KEEP2")
    gone = _item(h, bid, cid, tid, "ARCHIVE ME")
    _, _, _, last = _drain(h, bid, limit=50)
    since, after = last["next_since"], last["next_after_id"]
    time.sleep(0.05)
    r = client.post(
        f"/v1/businesses/{bid}/catalog/items/bulk-archive", headers=h, json={"item_ids": [gone]}
    )
    assert r.status_code == 204, r.text
    body = _index(h, bid, since=since, after_id=after)
    assert body["deleted_ids"] == [gone]
    assert keep not in [i["id"] for i in body["items"]]
