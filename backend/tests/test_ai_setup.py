"""The owner's own AI keys and models: checked before they are kept, never sent back, used at once, seen by the owner only."""
import asyncio
import uuid

import httpx
import pytest

from app.config import get_settings
from app.database import async_session_factory
from app.models.owner_ops import ProviderCredential
from app.services import ai_setup
from tests.test_item_card import S, client

KEY = "test-google-key-000000001234"


@pytest.fixture(scope="module")
def s():
    return S()


@pytest.fixture(autouse=True)
def google(monkeypatch):
    """A Google that knows one key, and writes down what it was asked."""
    asked: list[tuple[str, dict, dict]] = []
    seen = {"asked": asked, "status": 200}
    offers = [
        {"name": "models/gemini-9-flash", "supportedGenerationMethods": ["generateContent"]},
        {"name": "models/gemini-9-pro", "supportedGenerationMethods": ["generateContent"]},
        {"name": "models/gemini-9-flash-image", "supportedGenerationMethods": ["generateContent"]},
        {"name": "models/gemini-9-hydrogen", "supportedGenerationMethods": ["generateContent"]},
        {"name": "models/gemini-9-transcribe-live", "supportedGenerationMethods": ["bidiGenerateContent"]},
        {"name": "models/gemini-9-flash-tts", "supportedGenerationMethods": ["generateContent"]},
        {"name": "models/gemini-9-live", "supportedGenerationMethods": ["bidiGenerateContent"]},
    ]
    real = httpx.AsyncClient.request

    async def request(self, method, url, **k):
        if not any(x in str(url) for x in ("googleapis", "groq.com", "openrouter.ai")):
            return await real(self, method, url, **k)
        h = k.get("headers") or {}
        asked.append((str(url), h, k.get("json") or {}))
        good = KEY in (h.get("x-goog-api-key") or h.get("Authorization") or "")
        reply = {"models": offers, "name": "auth_tokens/x", "candidates": [{"content": {"parts": [{"text": '{"text": "Hello", "kind": "hello"}'}]}}]}
        return httpx.Response(seen["status"] if good else 400, request=httpx.Request(method, str(url)), json=reply)

    monkeypatch.setattr(httpx.AsyncClient, "request", request)
    for f in ("google_ai_api_key", "groq_api_key", "openrouter_api_key"):
        monkeypatch.setattr(get_settings(), f, None)
    monkeypatch.setattr(get_settings(), "live_voice_model", "gemini-4-live")
    ai_setup._lists.clear()
    return seen


def call(s, method, path="", **k):
    return client.request(method, f"{s.base}/ai-setup{path}", headers=k.pop("headers", s.h), **k)


def key_of(body, name="gemini"):
    return next(k for k in body["keys"] if k["name"] == name)


def test_only_the_owner(s):
    for method, path in (("GET", ""), ("PUT", "/keys/gemini"), ("DELETE", "/keys/gemini"), ("PUT", "/models"), ("POST", "/test")):
        assert call(s, method, path, headers=s.staff, json={"value": KEY} if method == "PUT" else None).status_code == 403
        assert client.request(method, f"{s.base}/ai-setup{path}").status_code == 401


def test_a_wrong_key_is_not_kept(s, google):
    assert key_of(call(s, "GET").json())["set"] is None
    r = call(s, "PUT", "/keys/gemini", json={"value": "a-wrong-key-0000000000"})
    assert r.status_code == 422 and "refused" in r.text and "a-wrong-key" not in r.text
    assert call(s, "PUT", "/keys/gemini", json={"value": "two words and spaces here"}).status_code == 422
    assert call(s, "PUT", "/keys/other", json={"value": KEY}).status_code == 422
    google["status"] = 503
    assert "does not answer" in call(s, "PUT", "/keys/gemini", json={"value": KEY}).text
    assert key_of(call(s, "GET").json())["set"] is None
    assert "not set up" in client.post(f"{s.base}/agent/chat", headers=s.h, json={"message": "tell me a little story"}).text


def test_a_saved_key_and_models_work_at_once_and_are_never_shown(s, google):
    r = call(s, "PUT", "/keys/gemini", json={"value": f"  {KEY}\n"})
    assert r.status_code == 200 and KEY not in r.text
    k = key_of(r.json())
    assert (k["set"], k["last4"]) == ("here", "1234")

    async def stored():
        async with async_session_factory() as db:
            return [x.encrypted_value for x in (await db.execute(ProviderCredential.__table__.select().where(ProviderCredential.business_id == uuid.UUID(s.bid)))).all()]
    kept = asyncio.run(stored())
    assert len(kept) == 1 and KEY not in kept[0]

    parts = {p["part"]: p for p in r.json()["models"]}
    assert "gemini-9-flash" in parts["answers"]["choices"] and "gemini-9-flash" in parts["photo"]["choices"]
    assert "gemini-9-live" in parts["live"]["choices"] and "gemini-9-flash-tts" in parts["speech"]["choices"]
    every = [c for p in parts.values() for c in p["choices"]]
    assert not {"gemini-9-pro", "gemini-9-flash-image", "gemini-9-hydrogen", "gemini-9-transcribe-live"} & set(every)

    assert call(s, "PUT", "/models", json={"answers": "gemini-made-up"}).status_code == 422
    assert call(s, "PUT", "/models", json={"other": "x"}).status_code == 422
    r = call(s, "PUT", "/models", json={"answers": "gemini-9-flash", "live": "gemini-9-live", "voice": "Kore", "speech": "gemini-9-flash-tts"})
    assert r.status_code == 200 and {p["part"]: p["now"] for p in r.json()["models"]}["answers"] == "gemini-9-flash"

    google["asked"].clear()
    assert "Hello" in client.post(f"{s.base}/agent/chat", headers=s.h, json={"message": "tell me a little story"}).text
    url, h, _ = google["asked"][-1]
    assert "gemini-9-flash:" in url and KEY not in url and h["x-goog-api-key"] == KEY
    live = client.post(f"{s.base}/agent/live-token", headers=s.h, json={}).json()
    assert live["on"] and live["model"] == "models/gemini-9-live"
    assert get_settings().gemini_model != "gemini-9-flash"  # another shop keeps the usual one

    got = call(s, "POST", "/test").json()
    assert [t["ok"] for t in got] == [True] * 4
    google["status"] = 429
    got = call(s, "POST", "/test").json()
    assert not any(t["ok"] for t in got) and "billing" in got[0]["why"]


def test_removing_the_key_falls_back_to_the_server(s, monkeypatch):
    monkeypatch.setattr(get_settings(), "google_ai_api_key", "server-key-0000000000")
    r = call(s, "DELETE", "/keys/gemini")
    assert key_of(r.json()) | {"name": ""} == {"name": "", "set": "server", "last4": None, "at": None}
    monkeypatch.setattr(get_settings(), "google_ai_api_key", None)
    assert key_of(call(s, "GET").json())["set"] is None
    assert call(s, "POST", "/test").status_code == 422
