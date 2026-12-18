import json
import uuid

from fastapi.testclient import TestClient

from app.main import app
from tests.test_agent_tools_router import _item
from tests.test_staff_financial_redaction import _owner_and_business, _staff_headers

client = TestClient(app)


def rpc(h, method, params=None, rid=1, extra=None):
    hh = dict(h)
    hh.update(extra or {})
    body = {"jsonrpc": "2.0", "id": rid, "method": method}
    if params is not None:
        body["params"] = params
    return client.post("/mcp", headers=hh, json=body)


def test_requires_auth_and_handshake():
    assert client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "ping"}).status_code == 401
    h, _ = _owner_and_business()
    init = rpc(h, "initialize", {}).json()["result"]
    assert init["protocolVersion"] and "tools" in init["capabilities"]
    assert rpc(h, "ping").json()["result"] == {}
    note = client.post("/mcp", headers=h, json={"jsonrpc": "2.0", "method": "notifications/initialized"})
    assert note.status_code == 202
    assert rpc(h, "nope").json()["error"]["code"] == -32601
    assert client.post("/mcp", headers=h, content="{bad").status_code == 400


def test_tools_list_schema_and_staff_view():
    h, bid = _owner_and_business()
    tools = {t["name"]: t for t in rpc(h, "tools/list").json()["result"]["tools"]}
    assert {"search_items", "stock_of", "record_physical_count", "purchase_summary"} <= set(tools)
    sch = tools["record_physical_count"]["inputSchema"]
    assert sch["properties"]["counted_qty"]["type"] == "number" and "approves" in tools["record_physical_count"]["description"]
    staff = _staff_headers(h, bid)
    names = {t["name"] for t in rpc(staff, "tools/list").json()["result"]["tools"]}
    assert "purchase_summary" not in names and "stock_of" in names


def test_read_call_and_bad_arguments():
    h, bid = _owner_and_business()
    item_id = _item(h, bid)
    r = rpc(h, "tools/call", {"name": "stock_of", "arguments": {"item": "sugar"}}).json()["result"]
    assert r["isError"] is False and item_id in r["content"][0]["text"]
    bad = rpc(h, "tools/call", {"name": "stock_of", "arguments": {}}).json()["result"]
    assert bad["isError"] is True and "missing_argument" in bad["content"][0]["text"]
    unknown = rpc(h, "tools/call", {"name": "zzz", "arguments": {}}).json()["result"]
    assert unknown["isError"] is True


def test_write_is_only_proposed_and_mcp_cannot_approve():
    h, bid = _owner_and_business()
    item_id = _item(h, bid)
    before = client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=h).json()
    res = rpc(h, "tools/call", {"name": "record_physical_count", "arguments": {"item_id": item_id, "counted_qty": 7}}).json()["result"]
    payload = json.loads(res["content"][0]["text"])
    assert payload["status"] == "needs_user_approval" and payload["approval_code"]
    assert len(client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=h).json()) == len(before)
    names = {t["name"] for t in rpc(h, "tools/list").json()["result"]["tools"]}
    assert not any("confirm" in n or "approve" in n for n in names)
    # the user approves in the app
    c = client.post(f"/v1/businesses/{bid}/agent/confirm", headers=h, json={"confirm_token": payload["approval_code"]})
    assert c.status_code == 200, c.text


def test_business_header_scopes_and_foreign_business_is_refused():
    h, bid = _owner_and_business()
    ok = rpc(h, "tools/list", extra={"X-Business-Id": bid})
    assert ok.status_code == 200
    other = rpc(h, "tools/list", extra={"X-Business-Id": str(uuid.uuid4())})
    assert other.status_code == 403
    assert rpc(h, "tools/list", extra={"X-Business-Id": "not-a-uuid"}).status_code == 403


def test_pending_list_approve_and_reject_in_app():
    h, bid = _owner_and_business()
    item_id = _item(h, bid)
    base = f"/v1/businesses/{bid}/agent"
    for qty in (7, 8):
        rpc(h, "tools/call", {"name": "record_physical_count", "arguments": {"item_id": item_id, "counted_qty": qty}})
    pend = client.get(f"{base}/pending", headers=h).json()
    assert len(pend) == 2 and all(p["tool"] == "record_physical_count" and "Record a count" in p["summary"] for p in pend)
    before = len(client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=h).json())

    a = client.post(f"{base}/pending/{pend[0]['id']}/approve", headers=h)
    assert a.status_code == 200, a.text
    assert len(client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=h).json()) == before + 1
    assert client.post(f"{base}/pending/{pend[0]['id']}/approve", headers=h).status_code == 400  # once

    assert client.delete(f"{base}/pending/{pend[1]['id']}", headers=h).status_code == 204
    assert client.get(f"{base}/pending", headers=h).json() == []
    assert len(client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=h).json()) == before + 1


def test_pending_is_private_to_the_proposing_user():
    h, bid = _owner_and_business()
    item_id = _item(h, bid)
    base = f"/v1/businesses/{bid}/agent"
    rpc(h, "tools/call", {"name": "record_physical_count", "arguments": {"item_id": item_id, "counted_qty": 3}})
    pid = client.get(f"{base}/pending", headers=h).json()[0]["id"]
    staff = _staff_headers(h, bid)
    assert client.get(f"{base}/pending", headers=staff).json() == []
    assert client.post(f"{base}/pending/{pid}/approve", headers=staff).status_code == 400
    other, _ = _owner_and_business()
    assert client.get(f"{base}/pending", headers=other).status_code == 403
    assert client.post(f"{base}/pending/{pid}/approve", headers=h).status_code == 200  # still there for its owner
