"""The assistant's report answers: right numbers, right words, no money for staff, no second AI call."""
import json
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.agent_loop import card_question, detect_lang, quick_plan
from app.services.agent_reports import TOPICS, amount, inr, num, resolve_period
from tests.test_staff_financial_redaction import _owner_and_business, _staff_headers
from tests.test_trade_purchases import _catalog_item_id, _line_body, _supplier_id

client = TestClient(app)


def _report(h, bid, **args):
    return client.post(f"/v1/businesses/{bid}/agent/tools/report/call", headers=h, json={"args": args})


def _shop():
    h, bid = _owner_and_business()
    sid, iid = _supplier_id(h, bid), _catalog_item_id(h, bid)
    r = client.post(
        f"/v1/businesses/{bid}/trade-purchases", headers=h,
        json={"purchase_date": date.today().isoformat(), "supplier_id": sid, "lines": [_line_body(iid)]},
    )
    assert r.status_code == 201, r.text
    return h, bid, iid, sid


def test_numbers_and_units_read_naturally():
    assert [num(v) for v in (25, 25.0, 12.5, 118000, 2500000, -4)] == ["25", "25", "12.5", "1,18,000", "25,00,000", "-4"]
    assert (amount(1, "BOX"), amount(25.0, "BAG"), amount(3, "kg")) == ("1 box", "25 bags", "3 kg")
    assert inr(105000) == "₹1,05,000"


def test_a_running_month_is_compared_with_the_same_days_before():
    assert resolve_period({}, date(2026, 3, 31))[1:] == (date(2026, 3, 1), date(2026, 3, 31), date(2026, 2, 1), date(2026, 2, 28))
    assert resolve_period({"period": "last month"}, date(2026, 3, 5))[1:3] == (date(2026, 2, 1), date(2026, 2, 28))
    assert resolve_period({"period": "week"}, date(2026, 12, 24))[1:] == (date(2026, 12, 21), date(2026, 12, 24), date(2026, 12, 14), date(2026, 12, 17))


def test_purchase_report_matches_the_reports_page():
    h, bid, *_ = _shop()
    today = date.today().isoformat()
    out = _report(h, bid, topic="purchases", date_from=today, date_to=today).json()["result"]
    page = client.get(f"/v1/businesses/{bid}/reports/trade-summary", headers=h, params={"from": today, "to": today}).json()
    assert out["metrics"][0]["value"] == pytest.approx(float(page["total_purchase"]), abs=0.01)
    assert out["metrics"][1]["value"] == int(page["deals"]) == 1
    assert out["bars"]["items"][0]["value"] == out["metrics"][0]["value"]
    assert out["say"]["en"] and out["say"]["ml"]


def test_every_topic_answers_and_empty_businesses_do_not_break():
    h, bid, iid, _ = _shop()
    name = client.get(f"/v1/businesses/{bid}/catalog-items/{iid}", headers=h).json()["name"]
    empty_h, empty_bid = _owner_and_business()
    for topic in TOPICS:
        said = {t: name for t in ("item", "sellers", "history")} | {"bill": "1", "supplier": "Nobody", "broker": "Nobody", "category": "General", "how_to": "purchase"}
        r = _report(h, bid, topic=topic, **({"name": said[topic]} if topic in said else {}))
        assert r.status_code == 200, (topic, r.text)
        assert r.json()["result"]["say"]["ml"], topic
        if topic not in said:
            assert _report(empty_h, empty_bid, topic=topic).status_code == 200, topic
    assert _report(h, bid, topic="weather").status_code == 422
    assert _report(h, bid, topic="purchases", date_from="2026-02-01", date_to="2026-01-01").status_code == 422


def test_staff_never_get_money_from_a_report():
    h, bid, iid, _ = _shop()
    name = client.get(f"/v1/businesses/{bid}/catalog-items/{iid}", headers=h).json()["name"]
    staff = _staff_headers(h, bid)
    for topic in ("purchases", "suppliers", "brokers", "prices", "payments"):
        assert _report(staff, bid, topic=topic).status_code == 403, topic
    for topic in ("item", "stock", "low_stock", "sold", "not_checked", "deliveries"):
        r = _report(staff, bid, topic=topic, **({"name": name} if topic == "item" else {}))
        assert r.status_code == 200, (topic, r.text)
        assert "₹" not in r.text and '"money"' not in r.text and "രൂപ" not in r.text, topic


def test_waiting_deliveries_are_oldest_first():
    h, bid, iid, sid = _shop()
    old = (date.today() - timedelta(days=9)).isoformat()
    assert client.post(f"/v1/businesses/{bid}/trade-purchases", headers=h, json={"purchase_date": old, "supplier_id": sid, "lines": [{**_line_body(iid), "qty": 7}]}).status_code == 201
    out = _report(h, bid, topic="deliveries").json()["result"]
    assert out["metrics"][0]["value"] == 2
    assert out["rows"][0]["value"] in (8, 9, 10) and out["rows"][0]["tone"] == "bad"


def test_plain_questions_need_no_ai_and_others_are_left_to_it():
    assert quick_plan("What is low on stock?")["args"] == {"topic": "low_stock"}
    assert quick_plan("Which deliveries are pending?")["args"] == {"topic": "deliveries"}
    assert quick_plan("Total purchases this month")["args"] == {"topic": "purchases", "period": "month"}
    for t in ("Buy 50 bags of sugar", "low stock of sugar from Kalpaka last year", "today's purchases from Kalpaka", "hello", "sold 5 bags"):
        assert quick_plan(t) is None, t


def test_reply_language_follows_the_message():
    assert detect_lang("പഞ്ചസാര എത്ര ഉണ്ട്?") == "ml"
    assert detect_lang("sugar ethra undu") == "ml"
    assert detect_lang("how much sugar is there") == "en"


def test_the_form_asks_for_everything_missing_in_one_question():
    card = {"issues": [{"field": "supplier", "message": "x"}, {"field": "rate", "message": "y"}, {"field": "rate", "message": "z"}]}
    assert card_question(card, "en") == "Please tell me the supplier and the purchase rate."
    assert "സപ്ലയർ" in card_question(card, "ml")
    assert "Save" in card_question({"issues": []}, "en")


def test_chat_answers_a_report_with_one_ai_call_and_knows_the_screen(monkeypatch):
    from app.routers import agent_tools

    h, bid, *_ = _shop()
    calls = []

    async def planner(messages, tools):
        calls.append((messages, tools))
        return {"tool": "report", "args": {"topic": "suppliers", "period": "month"}, "lang": "ml"}

    async def fake(db, business_id):
        return planner

    monkeypatch.setattr(agent_tools, "get_planner", fake)
    screen = {"page": "Item", "route": "/catalog/item/1", "facts": ["Sugar M30"]}
    r = client.post(f"/v1/businesses/{bid}/agent/chat", headers=h, json={"message": "who do we buy most from", "screen": screen})
    ev = [json.loads(x) for x in r.text.splitlines() if x.strip()]
    assert [e["type"] for e in ev] == ["tool", "data", "text", "done"]
    assert len(calls) == 1
    assert ev[2]["text"] == ev[1]["data"]["say"]["ml"]
    assert "Sugar M30" in calls[0][0][-2]["content"]
    assert "low_stock" not in {t["name"] for t in calls[0][1]}

    r = client.post(f"/v1/businesses/{bid}/agent/chat", headers=h, json={"message": "What is low on stock?"})
    assert [json.loads(x)["type"] for x in r.text.splitlines() if x.strip()] == ["tool", "data", "text", "done"]
    assert len(calls) == 1  # answered without the AI


# Every Malayalam question the Assistant offers (web/src/features/assistant/SuggestedPrompts.tsx), and more ways to say them
@pytest.mark.parametrize("text, topic", [
    ("എന്താണ് കുറവ്?", "low_stock"), ("ഇന്ന് എന്ത് ഓർഡർ ചെയ്യണം?", "low_stock"), ("kuravulla sadhanam", "low_stock"),
    ("എണ്ണാനുള്ളത് എന്താണ്?", "not_checked"), ("ഞാൻ ഇന്ന് എന്ത് ചെയ്തു?", "staff"), ("സ്റ്റാഫ് ഇന്ന് എന്ത് ചെയ്തു?", "staff"),
    ("വരാനുള്ള സാധനം ഏതൊക്കെ?", "deliveries"), ("ഈ മാസം എത്ര വാങ്ങി?", "purchases"), ("ഇന്നത്തെ പർച്ചേസ്", "purchases"), ("ee masam ethra vangi", "purchases"),
    ("വില മാറിയത് കാണിക്കൂ", "prices"), ("ഇന്ന് കട എങ്ങനെയുണ്ട്?", "status"), ("ഇന്ന് വിറ്റത് എത്ര?", "sold"), ("ആകെ സ്റ്റോക്ക്", "stock"), ("പഞ്ചസാര ആരാണ് തരുന്നത്?", "sellers"),
])
def test_malayalam_questions_need_no_ai(text, topic):
    assert quick_plan(text)["args"]["topic"] == topic
    assert detect_lang(text) == "ml"


def test_malayalam_orders_are_left_to_the_ai():
    for t in ("പുതിയ പർച്ചേസ് 10 ബാഗ് അരി", "അരി സ്റ്റോക്ക് എത്രയുണ്ട്", "സുരാജിൽ നിന്ന് 10 ബാഗ് വാങ്ങി"):
        assert quick_plan(t) is None, t


def test_chosen_malayalam_holds_for_english_questions_and_for_a_missing_key(monkeypatch):
    from app.config import get_settings

    for name in ("google_ai_api_key", "groq_api_key", "openai_api_key", "openrouter_api_key"):
        monkeypatch.setattr(get_settings(), name, None)
    h, bid = _owner_and_business()
    url = f"/v1/businesses/{bid}/agent/chat"
    says = lambda **b: [e["text"] for e in map(json.loads, client.post(url, headers=h, json=b).text.splitlines()) if e["type"] == "text"][-1]
    assert detect_lang(says(message="What is low on stock?", lang="ml")) == "ml"
    assert detect_lang(says(message="What is low on stock?", lang="en")) == "en"
    assert detect_lang(says(message="എന്താണ് കുറവ്?", lang="en")) == "ml"
    assert "Google AI key" in says(message="tell me a story", lang="ml") and "സെറ്റ് ചെയ്തിട്ടില്ല" in says(message="tell me a story", lang="ml")


def test_live_talk_is_told_the_chosen_language():
    from app.services import live_voice as L

    base = dict(name="A", role="staff", items=[], suppliers=[], money=False, screen=None)
    assert "CHOSE MALAYALAM" in L.instructions(**base, malayalam=True) and "CHOSE MALAYALAM" not in L.instructions(**base)
