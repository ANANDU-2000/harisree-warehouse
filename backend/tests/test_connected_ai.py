"""Sign-in for Claude and ChatGPT: who may connect, and every way a key must stop."""
import asyncio
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select, update

from app.database import async_session_factory
from app.models import ConnectedAI, ConnectedAIKey, Membership, User
from app.services import connected_ai as C
from tests import connect_help as H
from tests.connect_help import client
from tests.test_staff_financial_redaction import _owner_and_business, _staff_headers


@pytest.fixture(autouse=True)
def _limits():
    from app.routers import mcp, oauth

    for x in (oauth._REGISTER, oauth._TOKEN, mcp._QUESTIONS):
        x.reset()


def ping(key):
    return client.post("/mcp", headers={"Authorization": f"Bearer {key}"}, json={"jsonrpc": "2.0", "id": 1, "method": "ping"}).status_code


def run(work):
    async def go():
        async with async_session_factory() as db:
            out = await work(db)
            await db.commit()
            return out

    return asyncio.run(go())


def test_the_ai_tool_finds_its_way_from_the_address_alone():
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "initialize"})
    assert r.status_code == 401
    where = r.headers["www-authenticate"].split('resource_metadata="')[1].split('"')[0]
    info = client.get(where).json()
    assert info["resource"] == H.RESOURCE
    srv = client.get(f"{info['authorization_servers'][0]}/.well-known/oauth-authorization-server").json()
    assert srv["issuer"] == info["authorization_servers"][0] and srv["code_challenge_methods_supported"] == ["S256"] and srv["token_endpoint_auth_methods_supported"] == ["none"]
    # the tunnel ends the https before us: people's address is always https
    far = client.get("/.well-known/oauth-protected-resource", headers={"host": "dc.example.ts.net"}).json()
    assert far["resource"] == "https://dc.example.ts.net/mcp"


def test_connect_use_renew_and_disconnect():
    h, bid = _owner_and_business()
    H.switch(h, bid)
    cid = H.register()
    code, back = H.allow(h, bid, cid)
    assert back["state"] == "s 1&2" and back["iss"] == "http://testserver"
    keys = H.swap(cid, code).json()
    assert keys["token_type"] == "Bearer" and keys["expires_in"] == 3600 and ping(keys["access_token"]) == 200
    fresh = H.token(grant_type="refresh_token", refresh_token=keys["refresh_token"], client_id=cid).json()
    assert ping(fresh["access_token"]) == 200 and fresh["refresh_token"] != keys["refresh_token"]
    url = f"/v1/businesses/{bid}/connected-ai"
    seen = client.get(url, headers=h).json()
    assert seen["on"] and seen["address"] == H.RESOURCE and [t["name"] for t in seen["tools"]] == ["Claude"] and seen["tools"][0]["today"] == 0
    client.post("/mcp", headers={"Authorization": f"Bearer {fresh['access_token']}"}, json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "low_stock", "arguments": {}}})
    seen = client.get(url, headers=h).json()["tools"][0]
    assert seen["today"] == 1 and seen["last_used_at"]
    assert client.delete(f"{url}/{seen['id']}", headers=h).status_code == 204
    assert ping(fresh["access_token"]) == 401 and H.token(grant_type="refresh_token", refresh_token=fresh["refresh_token"], client_id=cid).status_code == 400
    assert client.get(url, headers=h).json()["tools"] == []


def test_only_known_return_addresses():
    for bad in ("https://evil.example/cb", "https://claude.ai.evil.example/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback/../../x", "http://claude.ai/api/mcp/auth_callback",
                "https://chatgpt.com/connector/oauth/a/b", "https://chatgpt.com@evil.example/connector/oauth/x", "https://claude.ai/api/mcp/auth_callback?x=1", "https://claude.ai/api/mcp/auth_callback\n", "javascript:alert(1)", ""):
        assert client.post("/oauth/register", json={"redirect_uris": [bad]}).status_code == 400, bad
    assert client.post("/oauth/register", json={"redirect_uris": ["https://chatgpt.com/connector/oauth/abc_1"]}).json()["client_name"] == "ChatGPT"
    local = "http://localhost:6274/oauth/callback"
    assert client.post("/oauth/register", json={"redirect_uris": [local]}).status_code == 201  # a test on this computer
    assert client.post("/oauth/register", headers={"host": "dc.example.ts.net"}, json={"redirect_uris": [local]}).status_code == 400  # never on the real address
    assert client.post("/oauth/register", content="{bad").status_code == 400


def test_the_allow_page_refuses_what_does_not_fit():
    h, bid = _owner_and_business()
    H.switch(h, bid)
    cid = H.register()
    url = f"/v1/businesses/{bid}/connected-ai"
    assert client.post(f"{url}/ask", headers=h, json=H.ask(cid)).json() == {"name": "Claude", "on": True}
    body, sig = cid.split(".")
    for change in ({"client_id": "x"}, {"client_id": f"{body}.{'A' * len(sig)}"}, {"redirect_uri": "https://evil.example/cb"}, {"redirect_uri": "https://chatgpt.com/connector_platform_oauth_redirect"},
                   {"code_challenge_method": "plain"}, {"code_challenge": ""}, {"response_type": "token"}, {"resource": "https://other.example/mcp"}):
        assert client.post(f"{url}/allow", headers=h, json=H.ask(cid, **change)).status_code == 422, change
    no = client.post(f"{url}/refuse", headers=h, json=H.ask(cid)).json()["to"]
    assert no.startswith(H.BACK + "?error=access_denied")


def test_only_the_owner_and_only_when_it_is_on():
    h, bid = _owner_and_business()
    cid = H.register()
    url = f"/v1/businesses/{bid}/connected-ai"
    assert client.get(url, headers=h).json()["on"] is False  # off at first
    assert client.post(f"{url}/allow", headers=h, json=H.ask(cid)).status_code == 409
    staff = _staff_headers(h, bid)
    other, _ = _owner_and_business()
    for who in (staff, other, {}):
        assert client.get(url, headers=who).status_code in (401, 403)
        assert client.put(url, headers=who, json={"on": True}).status_code in (401, 403)
        assert client.post(f"{url}/allow", headers=who, json=H.ask(cid)).status_code in (401, 403)
    _, keys = H.connect(h, bid)
    H.switch(h, bid, False)
    assert ping(keys["access_token"]) == 401
    H.switch(h, bid, True)
    assert ping(keys["access_token"]) == 200


def test_a_code_works_once_and_a_copied_one_closes_everything():
    h, bid = _owner_and_business()
    H.switch(h, bid)
    cid = H.register()
    code, _ = H.allow(h, bid, cid)
    keys = H.swap(cid, code).json()
    assert H.swap(cid, code).json()["error"] == "invalid_grant"
    assert ping(keys["access_token"]) == 401
    for wrong in ({"code_verifier": "w" * 64}, {"code_verifier": ""}, {"redirect_uri": "https://claude.com/api/mcp/auth_callback"}, {"client_id": H.register("https://chatgpt.com/connector_platform_oauth_redirect")}, {"resource": "https://other.example/mcp"}):
        code, _ = H.allow(h, bid, cid)
        assert H.swap(cid, code, **wrong).status_code == 400, wrong
        assert H.swap(cid, code).status_code == 400  # and it is used up
    code, _ = H.allow(h, bid, cid)
    run(lambda db: db.execute(update(ConnectedAIKey).where(ConnectedAIKey.key_hash == C._hash(code)).values(expires_at=C._now() - timedelta(seconds=1))))
    assert H.swap(cid, code).status_code == 400
    assert H.token(grant_type="client_credentials").json()["error"] == "unsupported_grant_type"


def test_an_old_renewal_key_that_turns_up_again_closes_the_connection():
    h, bid = _owner_and_business()
    cid, keys = H.connect(h, bid)
    again = {"grant_type": "refresh_token", "refresh_token": keys["refresh_token"], "client_id": cid}
    first = H.token(**again).json()
    assert H.token(**again).status_code == 200  # the first answer was lost: a second try within a minute is fine
    run(lambda db: db.execute(update(ConnectedAIKey).where(ConnectedAIKey.key_hash == C._hash(keys["refresh_token"])).values(used_at=C._now() - timedelta(minutes=5))))
    assert H.token(**again).status_code == 400
    assert ping(first["access_token"]) == 401
    assert H.token(**{**again, "refresh_token": first["refresh_token"]}).status_code == 400


def test_keys_end_after_an_hour_and_thirty_days():
    h, bid = _owner_and_business()
    cid, keys = H.connect(h, bid)
    past = {"expires_at": C._now() - timedelta(seconds=1)}
    run(lambda db: db.execute(update(ConnectedAIKey).where(ConnectedAIKey.key_hash == C._hash(keys["access_token"])).values(**past)))
    assert ping(keys["access_token"]) == 401
    run(lambda db: db.execute(update(ConnectedAIKey).where(ConnectedAIKey.key_hash == C._hash(keys["refresh_token"])).values(**past)))
    assert H.token(grant_type="refresh_token", refresh_token=keys["refresh_token"], client_id=cid).status_code == 400
    assert client.get(f"/v1/businesses/{bid}/connected-ai", headers=h).json()["tools"] == []


@pytest.mark.parametrize("what", ["password", "role", "blocked", "removed"])
def test_a_key_stops_when_the_person_changes(what):
    h, bid = _owner_and_business()
    cid, keys = H.connect(h, bid)
    assert ping(keys["access_token"]) == 200

    async def change(db):
        uid = (await db.execute(select(ConnectedAI.user_id).where(ConnectedAI.business_id == uuid.UUID(bid)))).scalar_one()
        if what == "password":
            await db.execute(update(User).where(User.id == uid).values(token_version=User.token_version + 1))
        elif what == "blocked":
            await db.execute(update(User).where(User.id == uid).values(is_blocked=True))
        elif what == "role":
            await db.execute(update(Membership).where(Membership.user_id == uid).values(role="manager"))
        else:
            await db.execute(update(User).where(User.id == uid).values(is_active=False))

    run(change)
    assert ping(keys["access_token"]) == 401
    assert H.token(grant_type="refresh_token", refresh_token=keys["refresh_token"], client_id=cid).status_code == 400


def test_the_key_opens_only_the_connection_and_the_app_key_does_not():
    h, bid = _owner_and_business()
    _, keys = H.connect(h, bid)
    for key in (keys["access_token"], keys["refresh_token"]):
        k = {"Authorization": f"Bearer {key}"}
        for path in ("/v1/me/businesses", f"/v1/businesses/{bid}/stock/list", f"/v1/businesses/{bid}/agent/pending", f"/v1/businesses/{bid}/connected-ai"):
            assert client.get(path, headers=k).status_code == 401, path
    assert ping(keys["refresh_token"]) == 401
    assert ping(h["Authorization"].split()[1]) == 401  # the app's own key is not for AI tools
    # a key for this address does not work under another name of the server
    r = client.post("/mcp", headers={"Authorization": f"Bearer {keys['access_token']}", "host": "dc.example.ts.net"}, json={"jsonrpc": "2.0", "id": 1, "method": "ping"})
    assert r.status_code == 401


def test_keys_are_stored_hashed_and_connecting_again_replaces_the_old_one():
    h, bid = _owner_and_business()
    _, one = H.connect(h, bid)
    _, two = H.connect(h, bid)
    assert ping(one["access_token"]) == 401 and ping(two["access_token"]) == 200
    assert len(client.get(f"/v1/businesses/{bid}/connected-ai", headers=h).json()["tools"]) == 1
    rows = run(lambda db: db.execute(select(ConnectedAIKey)))
    text = str([(r.key_hash, r.data) for r in rows.scalars().all()])
    assert two["access_token"] not in text and two["refresh_token"] not in text


def test_a_hundred_and_twenty_questions_an_hour(monkeypatch):
    from app.middleware.rate_limit import SlidingWindowLimiter
    from app.routers import mcp

    monkeypatch.setattr(mcp, "_QUESTIONS", SlidingWindowLimiter(max_requests=1, window_seconds=3600.0))
    h, bid = _owner_and_business()
    k = H.ai(h, bid)
    out = [client.post("/mcp", headers=k, json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "low_stock", "arguments": {}}}).json()["result"]["isError"] for _ in range(2)]
    assert out == [False, True]


@pytest.mark.parametrize("back", ["https://chatgpt.com/connector_platform_oauth_redirect", "https://chatgpt.com/connector/oauth/abc_123-X"])
def test_chatgpt_signs_in_renews_and_asks(back):
    h, bid = _owner_and_business()
    cid, keys = H.connect(h, bid, back)
    new = H.token(grant_type="refresh_token", refresh_token=keys["refresh_token"], client_id=cid, resource=H.RESOURCE).json()
    r = client.post("/mcp", headers={"Authorization": f"Bearer {new['access_token']}"}, json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "low_stock", "arguments": {}}})
    assert r.json()["result"]["isError"] is False
    assert client.get(f"/v1/businesses/{bid}/connected-ai", headers=h).json()["tools"][0]["name"] == "ChatGPT"


def test_the_owner_is_told_when_the_ai_tool_never_came_for_its_key():
    h, bid = _owner_and_business()
    H.switch(h, bid)
    cid = H.register()
    code, _ = H.allow(h, bid, cid)
    look = lambda: client.get(f"/v1/businesses/{bid}/connected-ai", headers=h).json()["unfinished"]
    assert look() is None  # it may still be on its way
    late = C._now() - timedelta(minutes=2)
    run(lambda db: db.execute(update(ConnectedAI).where(ConnectedAI.business_id == uuid.UUID(bid)).values(created_at=late)))
    assert look()["name"] == "Claude"
    assert H.swap(cid, code).status_code == 200
    assert look() is None


def test_android_knows_this_address_belongs_to_the_app():
    """The fingerprint must be the one the build checks (apps.yml), or phones show an address bar over the app."""
    import re
    from pathlib import Path

    from fastapi.testclient import TestClient

    from app.main import app
    from app.routers.oauth import ANDROID_KEY

    r = TestClient(app).get("/.well-known/assetlinks.json")
    target = r.json()[0]["target"]
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/json")
    assert target["sha256_cert_fingerprints"] == [ANDROID_KEY] and re.fullmatch(r"([0-9A-F]{2}:){31}[0-9A-F]{2}", ANDROID_KEY)
    gradle = (Path(__file__).parents[2] / "apps/android/app/build.gradle").read_text(encoding="utf-8")
    assert f"applicationId '{target['package_name']}'" in gradle
