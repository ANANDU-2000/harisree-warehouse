import uuid

from fastapi.testclient import TestClient

from app.main import app
from tests.test_staff_financial_redaction import _owner_and_business, _staff_headers

client = TestClient(app)


def test_tools_list_and_search_call_for_owner_and_staff():
    owner_h, bid = _owner_and_business()
    base = f"/v1/businesses/{bid}/agent"
    names = {t["name"] for t in client.get(f"{base}/tools", headers=owner_h).json()}
    assert "search_items" in names

    r = client.post(f"{base}/tools/search_items/call", headers=owner_h, json={"args": {"query": "sugar"}})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "ok"

    staff_h = _staff_headers(owner_h, bid)
    r = client.post(f"{base}/tools/search_items/call", headers=staff_h, json={"args": {"query": "sugar"}})
    assert r.status_code == 200, r.text
    assert "last_purchase_price" not in str(r.json())


def test_bad_arguments_unknown_tool_and_other_business():
    owner_h, bid = _owner_and_business()
    base = f"/v1/businesses/{bid}/agent"
    assert client.post(f"{base}/tools/search_items/call", headers=owner_h, json={"args": {}}).status_code == 422
    assert client.post(f"{base}/tools/nope/call", headers=owner_h, json={"args": {}}).status_code == 404
    assert client.post(f"{base}/confirm", headers=owner_h, json={"confirm_token": "x" * 20}).status_code == 400
    other_h, _ = _owner_and_business()
    assert client.get(f"{base}/tools", headers=other_h).status_code == 403
    assert client.get(f"/v1/businesses/{uuid.uuid4()}/agent/tools", headers=owner_h).status_code == 403


def _item(h, bid):
    from tests.test_staff_financial_redaction import _catalog_item_id

    return _catalog_item_id(h, bid)[0]


def test_count_write_needs_confirm_and_is_single_use():
    owner_h, bid = _owner_and_business()
    item_id = _item(owner_h, bid)
    base = f"/v1/businesses/{bid}/agent"

    stock = client.post(f"{base}/tools/stock_of/call", headers=owner_h, json={"args": {"item": "sugar"}})
    assert stock.status_code == 200, stock.text
    assert any(i["id"] == item_id for i in stock.json()["result"]["items"])

    before = client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=owner_h).json()
    p = client.post(
        f"{base}/tools/record_physical_count/call",
        headers=owner_h,
        json={"args": {"item_id": item_id, "counted_qty": 12}},
    )
    assert p.status_code == 200, p.text
    assert p.json()["status"] == "needs_confirm"
    mid = client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=owner_h).json()
    assert len(mid) == len(before)  # nothing written yet

    tok = p.json()["confirm_token"]
    c = client.post(f"{base}/confirm", headers=owner_h, json={"confirm_token": tok})
    assert c.status_code == 200, c.text
    assert c.json()["result"]["counted_qty"] in (12, "12", "12.000", 12.0)
    after = client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=owner_h).json()
    assert len(after) == len(before) + 1
    assert client.post(f"{base}/confirm", headers=owner_h, json={"confirm_token": tok}).status_code == 400


def test_other_users_token_is_rejected():
    owner_h, bid = _owner_and_business()
    item_id = _item(owner_h, bid)
    base = f"/v1/businesses/{bid}/agent"
    tok = client.post(
        f"{base}/tools/record_physical_count/call",
        headers=owner_h,
        json={"args": {"item_id": item_id, "counted_qty": 3}},
    ).json()["confirm_token"]
    staff_h = _staff_headers(owner_h, bid)
    assert client.post(f"{base}/confirm", headers=staff_h, json={"confirm_token": tok}).status_code == 400


def test_mark_arrived_needs_confirm_then_runs_once():
    from datetime import date

    from tests.test_trade_purchases import _catalog_item_id as tp_item, _line_body, _supplier_id

    owner_h, bid = _owner_and_business()
    sid = _supplier_id(owner_h, bid)
    iid = tp_item(owner_h, bid)
    pr = client.post(
        f"/v1/businesses/{bid}/trade-purchases",
        headers=owner_h,
        json={"purchase_date": date.today().isoformat(), "supplier_id": sid, "lines": [_line_body(iid)]},
    )
    assert pr.status_code == 201, pr.text
    pid = pr.json()["id"]
    base = f"/v1/businesses/{bid}/agent"

    pipe = client.post(f"{base}/tools/delivery_pipeline/call", headers=owner_h, json={"args": {}})
    assert pipe.status_code == 200, pipe.text
    assert "pending" in pipe.json()["result"]

    p = client.post(f"{base}/tools/mark_purchase_arrived/call", headers=owner_h, json={"args": {"purchase_id": pid}})
    assert p.json()["status"] == "needs_confirm"
    before = client.get(f"/v1/businesses/{bid}/trade-purchases/{pid}", headers=owner_h).json()
    assert before.get("arrived_at") in (None, "")
    c = client.post(f"{base}/confirm", headers=owner_h, json={"confirm_token": p.json()["confirm_token"]})
    assert c.status_code == 200, c.text
    after = client.get(f"/v1/businesses/{bid}/trade-purchases/{pid}", headers=owner_h).json()
    assert after.get("arrived_at")


def test_pending_token_is_stored_hashed_and_expired_rows_are_rejected():
    import asyncio
    from datetime import datetime, timedelta, timezone

    from sqlalchemy import select, update

    from app.database import async_session_factory
    from app.models import AgentPendingAction

    owner_h, bid = _owner_and_business()
    item_id = _item(owner_h, bid)
    base = f"/v1/businesses/{bid}/agent"
    tok = client.post(
        f"{base}/tools/record_physical_count/call",
        headers=owner_h,
        json={"args": {"item_id": item_id, "counted_qty": 4}},
    ).json()["confirm_token"]

    async def rows():
        async with async_session_factory() as s:
            return (await s.execute(select(AgentPendingAction).where(AgentPendingAction.business_id == uuid.UUID(bid)))).scalars().all()

    async def expire():
        async with async_session_factory() as s:
            await s.execute(
                update(AgentPendingAction)
                .where(AgentPendingAction.business_id == uuid.UUID(bid))
                .values(expires_at=datetime.now(timezone.utc) - timedelta(seconds=5))
            )
            await s.commit()

    got = asyncio.run(rows())
    assert len(got) == 1 and tok not in got[0].token_hash and len(got[0].token_hash) == 64
    asyncio.run(expire())
    assert client.post(f"{base}/confirm", headers=owner_h, json={"confirm_token": tok}).status_code == 400
    assert asyncio.run(rows()) == []  # consumed even though expired


def test_purchase_summary_needs_reports_access_and_validates_dates():
    from datetime import date

    from tests.test_trade_purchases import _catalog_item_id as tp_item, _line_body, _supplier_id

    owner_h, bid = _owner_and_business()
    sid, iid = _supplier_id(owner_h, bid), tp_item(owner_h, bid)
    assert client.post(
        f"/v1/businesses/{bid}/trade-purchases",
        headers=owner_h,
        json={"purchase_date": date.today().isoformat(), "supplier_id": sid, "lines": [_line_body(iid)]},
    ).status_code == 201
    base = f"/v1/businesses/{bid}/agent"
    today = date.today().isoformat()
    r = client.post(f"{base}/tools/purchase_summary/call", headers=owner_h, json={"args": {"date_from": today, "date_to": today}})
    assert r.status_code == 200, r.text
    assert set(r.json()["result"]) >= {"deals", "total_purchase", "total_qty"}
    bad = client.post(f"{base}/tools/purchase_summary/call", headers=owner_h, json={"args": {"date_from": today, "date_to": "2000-01-01"}})
    assert bad.status_code == 422
    staff_h = _staff_headers(owner_h, bid)
    assert "purchase_summary" not in {t["name"] for t in client.get(f"{base}/tools", headers=staff_h).json()}
    assert client.post(f"{base}/tools/purchase_summary/call", headers=staff_h, json={"args": {"date_from": today, "date_to": today}}).status_code == 403


def test_chat_streams_events_and_never_writes_without_confirm(monkeypatch):
    import json

    from app.routers import agent_tools

    owner_h, bid = _owner_and_business()
    item_id = _item(owner_h, bid)
    base = f"/v1/businesses/{bid}/agent"
    steps = iter([
        {"tool": "stock_of", "args": {"item": "sugar"}},
        {"tool": "record_physical_count", "args": {"item_id": item_id, "counted_qty": 9}},
    ])

    async def planner(messages, tools):
        return next(steps)

    async def fake_get_planner(db, business_id):
        return planner

    monkeypatch.setattr(agent_tools, "get_planner", fake_get_planner)
    before = client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=owner_h).json()
    r = client.post(f"{base}/chat", headers=owner_h, json={"message": "count sugar 9"})
    assert r.status_code == 200, r.text
    events = [json.loads(line) for line in r.text.splitlines() if line.strip()]
    assert [e["type"] for e in events] == ["tool", "data", "confirm", "done"]
    assert len(client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=owner_h).json()) == len(before)
    c = client.post(f"{base}/confirm", headers=owner_h, json={"confirm_token": events[2]["confirm_token"]})
    assert c.status_code == 200, c.text


def test_chat_without_ai_key_says_so_and_needs_membership(monkeypatch):
    from app.config import get_settings

    for name in ("google_ai_api_key", "groq_api_key", "openai_api_key", "openrouter_api_key"):
        monkeypatch.setattr(get_settings(), name, None)
    owner_h, bid = _owner_and_business()
    base = f"/v1/businesses/{bid}/agent"
    r = client.post(f"{base}/chat", headers=owner_h, json={"message": "hello"})
    assert r.status_code == 200 and "not set up" in r.text
    other_h, _ = _owner_and_business()
    assert client.post(f"{base}/chat", headers=other_h, json={"message": "hello"}).status_code == 403
    assert client.post(f"{base}/chat", headers=owner_h, json={"message": ""}).status_code == 422


def test_voice_endpoint_not_configured_and_with_fakes(monkeypatch):
    import json

    from app.config import get_settings

    for name in ("google_ai_api_key", "groq_api_key", "openai_api_key", "openrouter_api_key"):
        monkeypatch.setattr(get_settings(), name, None)

    from app.routers import agent_tools

    owner_h, bid = _owner_and_business()
    item_id = _item(owner_h, bid)
    url = f"/v1/businesses/{bid}/agent/voice"
    files = {"audio": ("a.wav", b"\x00" * 64, "audio/wav")}
    r = client.post(url, headers=owner_h, files=files)
    assert r.status_code == 200 and "not set up" in r.text

    class Stt:
        async def transcribe(self, audio, mime, language):
            return "count sugar nine"

    class Tts:
        async def speak(self, text, language):
            return b"wav", "audio/wav"

    steps = iter([{"tool": "record_physical_count", "args": {"item_id": item_id, "counted_qty": 9}}])

    async def planner(messages, tools):
        return next(steps)

    async def fake_planner(db, business_id):
        return planner

    monkeypatch.setattr(agent_tools, "get_voice_clients", lambda *a, **k: (Stt(), Tts()))
    monkeypatch.setattr(agent_tools, "get_planner", fake_planner)
    before = client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=owner_h).json()
    r = client.post(url, headers=owner_h, files=files)
    ev = [json.loads(x) for x in r.text.splitlines() if x.strip()]
    assert [e["type"] for e in ev] == ["transcript", "confirm", "timing", "done"]
    assert len(client.get(f"/v1/businesses/{bid}/stock/physical-counts/recent", headers=owner_h).json()) == len(before)
    other_h, _ = _owner_and_business()
    assert client.post(url, headers=other_h, files=files).status_code == 403


def test_confirmed_agent_write_is_audited_and_unconfirmed_is_not():
    import asyncio

    from sqlalchemy import select

    from app.database import async_session_factory
    from app.models.user_session import StaffActivityLog

    owner_h, bid = _owner_and_business()
    item_id = _item(owner_h, bid)
    base = f"/v1/businesses/{bid}/agent"

    async def rows():
        async with async_session_factory() as s:
            r = await s.execute(select(StaffActivityLog).where(
                StaffActivityLog.business_id == uuid.UUID(bid), StaffActivityLog.action_type == "VERIFICATION"))
            return r.scalars().all()

    tok = client.post(f"{base}/tools/record_physical_count/call", headers=owner_h,
                      json={"args": {"item_id": item_id, "counted_qty": 6}}).json()["confirm_token"]
    assert asyncio.run(rows()) == []  # proposing is not a change
    assert client.post(f"{base}/confirm", headers=owner_h, json={"confirm_token": tok}).status_code == 200
    logged = asyncio.run(rows())
    assert len(logged) == 1
    assert logged[0].details["tool"] == "record_physical_count" and logged[0].details["approved_by_user"] is True
    assert logged[0].details["args"]["counted_qty"] == 6


def test_chat_and_voice_have_an_hourly_usage_cap(monkeypatch):
    from app.middleware.rate_limit import SlidingWindowLimiter
    from app.routers import agent_tools

    owner_h, bid = _owner_and_business()
    monkeypatch.setattr(agent_tools, "_CHAT_LIMITER", SlidingWindowLimiter(max_requests=2, window_seconds=3600.0))
    monkeypatch.setattr(agent_tools, "_VOICE_LIMITER", SlidingWindowLimiter(max_requests=1, window_seconds=3600.0))
    chat = f"/v1/businesses/{bid}/agent/chat"
    codes = [client.post(chat, headers=owner_h, json={"message": "hi"}).status_code for _ in range(3)]
    assert codes == [200, 200, 429]
    files = {"audio": ("a.wav", b"\x00" * 64, "audio/wav")}
    voice = f"/v1/businesses/{bid}/agent/voice"
    assert client.post(voice, headers=owner_h, files=files).status_code == 200
    assert client.post(voice, headers=owner_h, files=files).status_code == 429
    # the cap is per user: another owner is unaffected
    other_h, other_bid = _owner_and_business()
    assert client.post(f"/v1/businesses/{other_bid}/agent/chat", headers=other_h, json={"message": "hi"}).status_code == 200
