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
    assert bad["isError"] is True and "item is missing" in bad["content"][0]["text"]
    unknown = rpc(h, "tools/call", {"name": "zzz", "arguments": {}}).json()["result"]
    assert unknown["isError"] is True


def test_write_is_only_proposed_and_mcp_cannot_approve():
    h, bid = _owner_and_business()
    item_id = _item(h, bid)
    before = client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=h).json()
    res = rpc(h, "tools/call", {"name": "record_physical_count", "arguments": {"item_id": item_id, "counted_qty": 7}}).json()["result"]
    payload = json.loads(res["content"][0]["text"])
    assert payload["status"] == "needs_user_approval" and "code" not in str(payload) and "token" not in str(payload)
    assert len(client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=h).json()) == len(before)
    names = {t["name"] for t in rpc(h, "tools/list").json()["result"]["tools"]}
    assert not any("confirm" in n or "approve" in n for n in names)
    # the user saves in the app
    base = f"/v1/businesses/{bid}/agent/pending"
    row = client.get(base, headers=h).json()[0]
    text = client.get(f"{base}/{row['id']}", headers=h).json()["card"]["text"]
    assert client.post(f"{base}/{row['id']}/save", headers=h, json={"text": text}).status_code == 200


def test_business_header_scopes_and_foreign_business_is_refused():
    h, bid = _owner_and_business()
    ok = rpc(h, "tools/list", extra={"X-Business-Id": bid})
    assert ok.status_code == 200
    other = rpc(h, "tools/list", extra={"X-Business-Id": str(uuid.uuid4())})
    assert other.status_code == 403
    assert rpc(h, "tools/list", extra={"X-Business-Id": "not-a-uuid"}).status_code == 403
