"""Phase B of the AI assistant spec (AGENTS.md): faster voice replies and no silent failures."""
import asyncio
import base64
import uuid

import httpx
from fastapi.testclient import TestClient

from app.main import app
from app.services import voice_turn as vt
from tests.test_staff_financial_redaction import _owner_and_business

client = TestClient(app)


def _run(coro):
    return asyncio.run(coro)


# ---- fake httpx so no network is used
class _Resp:
    def __init__(self, status, data):
        self.status_code, self._d = status, data

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError("bad", request=httpx.Request("POST", "http://x"), response=httpx.Response(self.status_code))

    def json(self):
        return self._d


def _fake_httpx(calls, plan):
    class C:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, **kw):
            calls.append((url, kw))
            return plan.pop(0)

    return C


def _gemini_audio():
    pcm = base64.b64encode(b"\x00\x01" * 100).decode()
    return {"candidates": [{"content": {"parts": [{"inlineData": {"data": pcm, "mimeType": "audio/L16;rate=24000"}}]}}]}


def setup_function(_):
    vt._DOWN.clear()


# 1. the reply is not held back by an old server library
def test_chat_and_voice_replies_send_content_encoding_identity():
    h, bid = _owner_and_business()
    r = client.post(f"/v1/businesses/{bid}/agent/chat", headers=h, json={"message": "hi"})
    assert r.status_code == 200
    assert r.headers.get("content-encoding") == "identity"
    r = client.post(f"/v1/businesses/{bid}/agent/voice", headers=h, files={"audio": ("s.wav", b"RIFF" + b"0" * 40, "audio/wav")})
    assert r.status_code == 200
    assert r.headers.get("content-encoding") == "identity"


# 2. old voice models are replaced
def test_gemini_tts_uses_the_current_model_and_falls_back_when_one_is_gone(monkeypatch):
    calls: list = []
    plan = [_Resp(404, {}), _Resp(200, _gemini_audio())]
    monkeypatch.setattr(vt.httpx, "AsyncClient", _fake_httpx(calls, plan))
    wav, mime = _run(vt.GeminiTts("k").speak("hello", "en-IN"))
    assert mime == "audio/wav" and wav.startswith(b"RIFF")
    assert "gemini-3.8-flash-tts" in calls[0][0]
    assert "preview-tts" not in calls[0][0]
    assert "gemini-3.8-flash-lite-tts" in calls[1][0]
    # the model that 404'd is not tried again straight away
    calls.clear()
    monkeypatch.setattr(vt.httpx, "AsyncClient", _fake_httpx(calls, [_Resp(200, _gemini_audio())]))
    _run(vt.GeminiTts("k").speak("hello", "en-IN"))
    assert "gemini-3.8-flash-lite-tts" in calls[0][0]


def test_sarvam_tts_asks_for_the_current_model(monkeypatch):
    calls: list = []
    monkeypatch.setattr(vt.httpx, "AsyncClient", _fake_httpx(calls, [_Resp(200, {"audios": [base64.b64encode(b"RIFFxxxx").decode()]})]))
    _run(vt.SarvamTts("k").speak("hello", "en-IN"))
    assert calls[0][1]["json"]["model"] == "bulbul:v3"
    assert "speaker" not in calls[0][1]["json"]  # v2 speakers are rejected by v3


# 3. a provider that just failed is skipped
def test_failover_stt_skips_a_provider_that_just_failed():
    seen = {"a": 0, "b": 0}

    class Dead:
        async def transcribe(self, audio, mime, language):
            seen["a"] += 1
            raise RuntimeError("down")

    class Ok:
        async def transcribe(self, audio, mime, language):
            seen["b"] += 1
            return "five bags"

    f = vt.FailoverStt([Dead(), Ok()])
    assert _run(f.transcribe(b"x", "audio/wav", "en-IN")) == "five bags"
    assert _run(f.transcribe(b"x", "audio/wav", "en-IN")) == "five bags"
    assert seen == {"a": 1, "b": 2}


def test_failover_stt_still_tries_everything_when_all_are_marked_down():
    class Ok:
        async def transcribe(self, audio, mime, language):
            return "ok"

    only = Ok()
    f = vt.FailoverStt([only])
    vt.mark_down(f"stt:{type(only).__name__}")
    assert _run(f.transcribe(b"x", "audio/wav", "en-IN")) == "ok"


# 4. voice turn: timing, text before audio, audio failure is reported
def _agent(events):
    async def run(text):
        for e in events:
            yield e

    return run


class _Stt:
    async def transcribe(self, audio, mime, language):
        return "stock of rava"


def _turn(stt, tts):
    async def go():
        return [e async for e in vt.run_voice_turn(stt, tts, b"x" * 10, "audio/wav", _agent([{"type": "text", "text": "5 bags"}, {"type": "done"}]), "en-IN")]

    return _run(go())


def test_voice_turn_reports_timing_and_sends_text_before_audio():
    class Tts:
        async def speak(self, text, language):
            return b"RIFF", "audio/wav"

    ev = _turn(_Stt(), Tts())
    kinds = [e["type"] for e in ev]
    assert kinds.index("text") < kinds.index("audio")
    t = next(e for e in ev if e["type"] == "timing")
    assert {"stt_ms", "agent_ms", "tts_ms"} <= set(t)
    assert kinds[-1] == "done"


def test_voice_turn_says_when_audio_failed_instead_of_staying_silent():
    class Tts:
        async def speak(self, text, language):
            raise RuntimeError("down")

    ev = _turn(_Stt(), Tts())
    kinds = [e["type"] for e in ev]
    assert "audio_failed" in kinds and "audio" not in kinds
    assert kinds.index("text") < kinds.index("audio_failed")


def test_a_hanging_speech_provider_is_cut_off_quickly(monkeypatch):
    monkeypatch.setattr(vt, "TTS_TIMEOUT_S", 0.2)

    class Tts:
        async def speak(self, text, language):
            await asyncio.sleep(5)
            return b"RIFF", "audio/wav"

    ev = _turn(_Stt(), Tts())
    assert "audio_failed" in [e["type"] for e in ev]


# 5. the AI planner: short timeout, dead provider skipped
def test_planner_cuts_off_a_hanging_provider_and_remembers_it(monkeypatch):
    from app.routers import agent_tools
    from app.services import llm_failover, llm_intent

    calls = {"gemini": 0, "groq": 0}

    async def keys(settings, db, business_id):
        return {"gemini": "g", "groq": "q", "openrouter": None}

    async def gemini(prompt, settings, k):
        calls["gemini"] += 1
        await asyncio.sleep(5)

    async def groq(prompt, settings, k):
        calls["groq"] += 1
        return {"text": "hi"}

    monkeypatch.setattr(llm_failover, "resolve_provider_keys", keys)
    monkeypatch.setattr(llm_intent, "_gemini_json", gemini)
    monkeypatch.setattr(llm_intent, "_groq_json", groq)
    monkeypatch.setattr(agent_tools, "PLANNER_TIMEOUT_S", 0.2)

    async def go():
        planner = await agent_tools.get_planner(None, uuid.uuid4())
        a = await planner([{"role": "user", "content": "x"}], [])
        b = await planner([{"role": "user", "content": "x"}], [])
        return a, b

    a, b = _run(go())
    assert a == {"text": "hi"} and b == {"text": "hi"}
    assert calls == {"gemini": 1, "groq": 2}  # the hung provider was skipped the second time


# 6. a key saved in owner settings turns voice on (chat already read it)
def test_voice_uses_keys_saved_in_owner_settings(monkeypatch):
    from types import SimpleNamespace

    from app.routers import agent_tools

    env_only = SimpleNamespace(sarvam_api_key=None, google_ai_api_key=None, groq_api_key=None)
    monkeypatch.setattr("app.config.get_settings", lambda: env_only)
    assert agent_tools.get_voice_clients() is None
    assert agent_tools.get_voice_clients({"gemini": "saved-key", "groq": None}) is not None
