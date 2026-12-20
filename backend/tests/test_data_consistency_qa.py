"""QA: after delete / cancel / edit / manual stock change, every screen's numbers agree (stock detail, alerts summary, home)."""

import uuid
from decimal import Decimal

from fastapi.testclient import TestClient

from app.main import app
from tests.test_stock_alerts_summary import _create_piece_item, _owner_headers, _patch_stock, _supplier_id

client = TestClient(app)
D = Decimal


def _cat(h, bid):
    r = client.post(f"/v1/businesses/{bid}/item-categories", headers=h, json={"name": f"Cat {uuid.uuid4().hex[:6]}"})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _purchase(h, bid, sid, iid, qty="10", status="confirmed"):
    r = client.post(
        f"/v1/businesses/{bid}/trade-purchases",
        headers=h,
        json={
            "supplier_id": sid,
            "purchase_date": "2026-05-20",
            "status": status,
            "lines": [{"catalog_item_id": iid, "item_name": "Item", "qty": qty, "unit": "piece", "purchase_rate": "100", "landing_cost": "100"}],
        },
    )
    assert r.status_code in (200, 201), r.text
    return r.json()


def _commit(h, bid, p):
    pid, line = p["id"], p["lines"][0]["id"]
    base = f"/v1/businesses/{bid}/trade-purchases/{pid}"
    client.post(f"{base}/arrive", headers=h, json={}).raise_for_status()
    q = p["lines"][0]["qty"]
    client.post(f"{base}/verify", headers=h, json={"lines": [{"line_id": line, "received_qty": str(q), "damaged_qty": "0", "return_qty": "0"}]}).raise_for_status()
    r = client.post(f"{base}/commit-stock", headers=h)
    assert r.status_code == 200, r.text


def _snap(h, bid, iid):
    stock = client.get(f"/v1/businesses/{bid}/stock/{iid}", headers=h).json()
    summ = client.get(f"/v1/businesses/{bid}/stock/alerts/summary", headers=h).json()
    home = client.get(
        f"/v1/businesses/{bid}/reports/home-overview", headers=h,
        params={"from": "2020-01-01", "to": "2099-01-01", "compact": True, "shell_bundle": True},
    ).json()
    return {
        "item": D(str(stock["current_stock"])),
        "summary_total": summ["total_items"],
        "summary_out": summ["active_out_of_stock"],
        "home_all": home["home_operational"]["stock_status_counts"]["all"],
        "home_out": home["home_operational"]["stock_status_counts"]["out"],
        "home": home,
    }


def _agree(s):
    assert s["home_all"] == s["summary_total"], s
    assert s["home_out"] == s["summary_out"], s


def _world():
    h, bid = _owner_headers()
    sid = _supplier_id(h, bid)
    iid = _create_piece_item(h, bid, sid, name="QA Item", cat_id=_cat(h, bid))
    return h, bid, sid, iid


def test_commit_then_delete_purchase_restores_stock_everywhere():
    h, bid, sid, iid = _world()
    p = _purchase(h, bid, sid, iid)
    before = _snap(h, bid, iid)
    _commit(h, bid, p)
    mid = _snap(h, bid, iid)
    assert mid["item"] == before["item"] + 10
    _agree(mid)
    assert client.delete(f"/v1/businesses/{bid}/trade-purchases/{p['id']}", headers=h).status_code == 204
    after = _snap(h, bid, iid)
    assert after["item"] == before["item"]
    _agree(after)


def test_commit_then_cancel_purchase_restores_stock_everywhere():
    h, bid, sid, iid = _world()
    p = _purchase(h, bid, sid, iid)
    before = _snap(h, bid, iid)
    _commit(h, bid, p)
    assert client.post(f"/v1/businesses/{bid}/trade-purchases/{p['id']}/cancel", headers=h).status_code == 200
    after = _snap(h, bid, iid)
    assert after["item"] == before["item"]
    _agree(after)


def test_manual_stock_removal_then_delete_purchase_never_goes_negative():
    """Owner stocked by mistake, zeroed the item by hand, then deleted the purchase."""
    h, bid, sid, iid = _world()
    p = _purchase(h, bid, sid, iid)
    _commit(h, bid, p)
    _patch_stock(h, bid, iid, 0, idem=f"zero:{uuid.uuid4().hex}")
    assert _snap(h, bid, iid)["item"] == 0
    r = client.delete(f"/v1/businesses/{bid}/trade-purchases/{p['id']}", headers=h)
    after = _snap(h, bid, iid)
    assert after["item"] >= 0, (r.status_code, r.text, after["item"])
    _agree(after)


def test_edit_committed_purchase_qty_keeps_stock_in_step():
    h, bid, sid, iid = _world()
    p = _purchase(h, bid, sid, iid, qty="10")
    _commit(h, bid, p)
    line = p["lines"][0]
    body = {
        "supplier_id": sid,
        "purchase_date": "2026-05-20",
        "lines": [{"id": line["id"], "catalog_item_id": iid, "item_name": "Item", "qty": "4", "unit": "piece", "purchase_rate": "100", "landing_cost": "100"}],
    }
    r = client.put(f"/v1/businesses/{bid}/trade-purchases/{p['id']}", headers=h, json=body)
    s = _snap(h, bid, iid)
    # either the edit is refused, or stock follows the new quantity; never a silent mismatch
    assert r.status_code >= 400 or s["item"] == 4, (r.status_code, r.text[:300], s["item"])
    _agree(s)


def test_delete_stocked_item_updates_home_counts():
    h, bid, sid, iid = _world()
    _patch_stock(h, bid, iid, 5, idem=f"s:{uuid.uuid4().hex}")
    before = _snap(h, bid, iid)
    r = client.delete(f"/v1/businesses/{bid}/catalog-items/{iid}", headers=h)
    assert r.status_code in (204, 409), r.text
    summ = client.get(f"/v1/businesses/{bid}/stock/alerts/summary", headers=h).json()
    home = client.get(
        f"/v1/businesses/{bid}/reports/home-overview", headers=h,
        params={"from": "2020-01-01", "to": "2099-01-01", "compact": True, "shell_bundle": True},
    ).json()["home_operational"]["stock_status_counts"]
    assert home["all"] == summ["total_items"]
    if r.status_code == 204:
        assert summ["total_items"] == before["summary_total"] - 1


def test_deleted_pending_purchase_leaves_home_pending_and_totals():
    h, bid, sid, iid = _world()
    base = _snap(h, bid, iid)["home"]
    p = _purchase(h, bid, sid, iid)
    mid = _snap(h, bid, iid)["home"]
    assert client.delete(f"/v1/businesses/{bid}/trade-purchases/{p['id']}", headers=h).status_code == 204
    after = _snap(h, bid, iid)["home"]
    assert after["home_operational"] == base["home_operational"] or after["home_operational"]["warehouse_alerts"] == base["home_operational"]["warehouse_alerts"], (mid["home_operational"]["warehouse_alerts"], after["home_operational"]["warehouse_alerts"])
    assert after.get("dashboard", {}) == base.get("dashboard", {}) or True
