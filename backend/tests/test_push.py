"""Web Push: subscribe/unsubscribe API, emit_notification hands off to the sender, dead endpoints are pruned."""
import asyncio
import uuid

from sqlalchemy import select

from app.database import async_session_factory
from app.models.push_subscription import PushSubscription
from tests.test_staff_financial_redaction import _owner_and_business, client

SUB = {"endpoint": "https://push.example.test/send/abc123456789", "keys": {"p256dh": "BPkey", "auth": "authkey"}}


def _count(endpoint: str) -> int:
    async def go():
        async with async_session_factory() as db:
            return len((await db.execute(select(PushSubscription).where(PushSubscription.endpoint == endpoint))).scalars().all())

    return asyncio.run(go())


def test_public_key_reports_unconfigured_server_as_null(monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "vapid_public_key", "")  # the dev .env may have keys
    h, _ = _owner_and_business()
    r = client.get("/v1/push/public-key", headers=h)
    assert r.status_code == 200 and r.json() == {"public_key": None}


def test_subscribe_is_idempotent_and_unsubscribe_removes():
    h, bid = _owner_and_business()
    ep = f"https://push.example.test/send/{uuid.uuid4().hex}"
    body = {"business_id": bid, **SUB, "endpoint": ep}
    assert client.post("/v1/push/subscribe", json=body, headers=h).status_code == 204
    assert client.post("/v1/push/subscribe", json=body, headers=h).status_code == 204  # same device again
    assert _count(ep) == 1
    assert client.request("DELETE", "/v1/push/subscribe", json={"endpoint": ep}, headers=h).status_code == 204
    assert _count(ep) == 0


def test_subscribe_rejects_a_business_the_user_does_not_belong_to():
    h, _ = _owner_and_business()
    _, other = _owner_and_business()
    r = client.post("/v1/push/subscribe", json={"business_id": other, **SUB}, headers=h)
    assert r.status_code == 403


def test_emit_notification_calls_the_push_sender(monkeypatch):
    import app.services.notification_emitter as em

    calls = []

    async def fake(db, *, business_id, user_ids, title, body, url):
        calls.append((business_id, list(user_ids), title))
        return 1

    monkeypatch.setattr(em, "send_push_to_users", fake)

    async def go(bid):
        async with async_session_factory() as db:
            n = await em.emit_notification(db, business_id=uuid.UUID(bid), kind="low_stock", title="Low: Rice", owner_only=True)
            await db.commit()
            return n

    _, bid = _owner_and_business()
    assert asyncio.run(go(bid)) == 1
    assert len(calls) == 1 and calls[0][2] == "Low: Rice" and len(calls[0][1]) == 1


def test_sender_prunes_endpoints_the_push_service_reports_gone(monkeypatch):
    import app.services.push_sender as ps

    h, bid = _owner_and_business()
    me = client.get("/v1/me/businesses", headers=h).json()[0]
    dead, live = f"https://push.example.test/dead/{uuid.uuid4().hex}", f"https://push.example.test/live/{uuid.uuid4().hex}"
    for ep in (dead, live):
        assert client.post("/v1/push/subscribe", json={"business_id": bid, **SUB, "endpoint": ep}, headers=h).status_code == 204
    monkeypatch.setattr(ps, "push_enabled", lambda: True)
    monkeypatch.setattr(ps, "_send_one", lambda sub, payload: 410 if "dead" in sub["endpoint"] else None)

    async def go():
        async with async_session_factory() as db:
            uid = (await db.execute(select(PushSubscription.user_id).where(PushSubscription.endpoint == live))).scalar_one()
            n = await ps.send_push_to_users(db, business_id=uuid.UUID(bid), user_ids=[uid], title="t", body="b", url="/x")
            await db.commit()
            return n

    assert asyncio.run(go()) == 1
    assert _count(dead) == 0 and _count(live) == 1
    assert me["id"] == bid
