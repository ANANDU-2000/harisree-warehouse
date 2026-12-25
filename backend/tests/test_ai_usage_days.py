"""AI cost for each day and person: every kind of use is counted once, and only the owner sees it."""
import asyncio
import json
import uuid
from datetime import timedelta

import httpx
import pytest

from app.config import get_settings
from app.database import async_session_factory
from app.models.owner_ops import AiUsageLog
from app.services import ai_meter
from app.services.business_time import business_today, day_start_utc
from tests.test_item_card import S, client


@pytest.fixture(scope="module")
def s():
    return S()


def _add(s, **k):
    async def go():
        async with async_session_factory() as db:
            db.add(AiUsageLog(business_id=uuid.UUID(s.bid), provider="gemini", **k))
            await db.commit()
    asyncio.run(go())


def test_thirty_days_split_by_kind_and_person(s):
    uid = next(p["id"] for p in s.req("GET", "/ai-usage")["people"] if p["role"] == "owner")
    today = business_today()
    noon = lambda back: day_start_utc(today - timedelta(days=back)) + timedelta(hours=12)  # noqa: E731
    _add(s, feature="live_voice", endpoint=f"live:{uid}", latency_ms=60_000, cost_estimate_paise=500, created_at=noon(2))
    _add(s, feature="photo", endpoint=f"photo:{uid}", cost_estimate_paise=35, created_at=noon(2))
    _add(s, feature="ai_report", endpoint="ai_reports.week", cost_estimate_paise=20, created_at=noon(2))
    _add(s, feature="photo", endpoint=f"photo:{uid}", cost_estimate_paise=9999, created_at=noon(31))
    _add(s, feature="question", endpoint=f"question:{uid}", cost_estimate_paise=10, created_at=day_start_utc(today) + timedelta(seconds=1))
    u = s.req("GET", "/ai-usage")
    assert len(u["days"]) == 30 and u["days"][-1]["day"] == today.isoformat()
    d = u["days"][-3]
    assert (d["voice"], d["photos"], d["questions"]) == (5.0, 0.35, 0.2) and d["people"] == {uid: 5.35}
    assert u["days"][-1]["questions"] == 0.1 and sum(x["photos"] for x in u["days"]) == 0.35
    assert next(p for p in u["people"] if p["id"] == uid)["rupees_today"] == 0.1
    staff = client.get(f"{s.base}/ai-usage", headers=s.staff).json()
    assert "days" not in staff and "people" not in staff


def test_a_typed_question_is_counted_for_the_person_who_asked(s, monkeypatch):
    monkeypatch.setattr(get_settings(), "google_ai_api_key", "k")
    real = httpx.AsyncClient.post

    async def post(self, url, **k):
        if "generativelanguage" not in str(url):
            return await real(self, url, **k)
        return httpx.Response(200, request=httpx.Request("POST", str(url)), json={"candidates": [{"content": {"parts": [{"text": json.dumps({"text": "Hello", "kind": "hello"})}]}}], "usageMetadata": {"promptTokenCount": 20000, "candidatesTokenCount": 500, "thoughtsTokenCount": 100}})

    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    before = s.req("GET", "/ai-usage")
    r = client.post(f"{s.base}/agent/chat", headers=s.staff, json={"message": "tell me a little story about the shop please"})
    assert "Hello" in r.text
    after = s.req("GET", "/ai-usage")
    assert after["questions"]["today"] == before["questions"]["today"] + 1
    assert after["days"][-1]["questions"] == pytest.approx(before["days"][-1]["questions"] + ai_meter.paise([("gemini-3.5-flash-lite", 20000, 600)]) / 100)
    assert len(after["days"][-1]["people"]) == len(before["days"][-1]["people"]) + 1


def test_nothing_is_counted_without_a_meter_and_nested_ones_do_not_count_twice():
    ai_meter.count("gemini-x", {"usageMetadata": {"promptTokenCount": 5}})
    with ai_meter.meter() as outer:
        with ai_meter.meter() as inner:
            ai_meter.count("gemini-x", {"usageMetadata": {"promptTokenCount": 5}})
        ai_meter.count("groq", {"usage": {"prompt_tokens": 7, "completion_tokens": 2}})
    assert inner == [("gemini-x", 5, 0)] and outer == [("groq", 7, 2)]
    assert ai_meter.paise([]) == 0
