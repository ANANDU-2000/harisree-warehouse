"""Live voice: the daily limit, what a spoken yes may save, and who may do what."""
import asyncio
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update

from app.config import get_settings
from app.database import async_session_factory
from app.main import app
from app.models.owner_ops import AiUsageLog
from app.routers import agent_live
from app.services import live_voice as L
from tests.test_staff_financial_redaction import _owner_and_business, _staff_headers
from tests.test_trade_purchases import _catalog_item_id, _supplier_id

client = TestClient(app)


@pytest.fixture(autouse=True)
def _fast(monkeypatch):
    monkeypatch.setattr(agent_live, "MIN_READ_S", 0.0)


def _names(h, bid):
    sid, iid = _supplier_id(h, bid), _catalog_item_id(h, bid)
    item = client.get(f"/v1/businesses/{bid}/catalog-items/{iid}", headers=h).json()["name"]
    sup = next(s["name"] for s in client.get(f"/v1/businesses/{bid}/suppliers", headers=h).json() if s["id"] == sid)
    return sup, item, iid


def _post(h, bid, path, **body):
    return client.post(f"/v1/businesses/{bid}/agent/{path}", headers=h, json=body)


def _screen(card):
    """What the web form sends back (PurchaseCard.draftOf)."""
    t = {k: v for k, v in card["terms"].items() if k != "broker_name"}
    return {
        "supplier_id": card["supplier"]["id"], "supplier": card["supplier"]["name"], "purchase_date": card["purchase_date"], "invoice_number": card["invoice_number"],
        "ask_rates": card["ask_rates"], "gst_inclusive": card["gst_inclusive"], "confirm_date": card["confirm_date"], "extras_asked": card["extras_asked"], "commission_said": card["commission_said"], "discount_rupees": card["discount_rupees"], "terms": t, "request_id": card["request_id"],
        "lines": [{"catalog_item_id": x["item"]["id"], "item": x["item"]["name"], "qty": x["qty"], "unit": x["unit"], "rate": x["rate"], "rate_basis": "per kg" if x["rate_basis_key"] == "per_kg" else "per bag",
                   "selling_rate": x["selling_rate"], "selling_rate_basis": x["selling_basis_key"], "same_rate": x["same_rate"], "same_selling_rate": x["same_selling_rate"], "no_selling_rate": x["no_selling_rate"]} for x in card["lines"]],
    }


def _filled(h, bid, sup, item, rate=2100, qty=5, **line):
    line = line or {"no_selling_rate": True}
    return _post(h, bid, "live/purchase", draft={}, said={"supplier": sup, "lines": [{"item": item, "qty": qty, "unit": "bag", "rate": rate, "rate_basis": "per_bag", **line}], "no_extras": True}).json()


def _bills(h, bid):
    return client.get(f"/v1/businesses/{bid}/trade-purchases", headers=h).json()


@pytest.mark.parametrize("t", ["yes", "Yes, save.", "ok save it", "അതെ", "ശരി, സേവ് ചെയ്തോ", "Sheri save cheytho", "yes yes correct"])
def test_a_clear_yes(t):
    assert L.is_yes(t)


@pytest.mark.parametrize("t", ["", "no", "yes but 60 bags", "wait", "yes make it sixty", "അല്ല", "ശരി, പക്ഷേ rate മാറ്റണം", "don't save", "what is the total", "save വേണ്ട", "yes 2100", "change the supplier ok"])
def test_not_a_yes(t):
    assert not L.is_yes(t)


def test_what_is_said_lands_on_the_right_line():
    d = L.merge_draft({}, {"supplier": "Sree", "lines": [{"item": "sugar", "qty": 50}]})
    d = L.merge_draft(d, {"lines": [{"rate": 2100, "rate_basis": "per_bag"}]})
    d = L.merge_draft(d, {"lines": [{"item": "SUGAR M30 50KG"}, {"item": "jaya rice", "qty": 10}]})
    assert [(x["item"], x["qty"], x.get("rate")) for x in d["lines"]] == [("SUGAR M30 50KG", 50, 2100), ("jaya rice", 10, None)]
    d = L.merge_draft({**d, "terms": {"payment_days": 7}, "supplier_id": "x"}, {"supplier": "Kalpaka"})
    assert "supplier_id" not in d and "terms" not in d  # another supplier: not the old terms
    assert len(L.merge_draft(d, {"lines": [{"item": "jaya rice", "remove": True}]})["lines"]) == 1
    swapped = L.merge_draft({"lines": [{"item": "RICE A", "catalog_item_id": "1", "qty": 5, "rate": 900}]}, {"lines": [{"line": 1, "item": "OIL"}]})["lines"][0]
    assert swapped == {"item": "OIL", "qty": 5}  # the old item's price is not kept


def test_the_form_opens_with_missing_parts_and_asks_once():
    h, bid = _owner_and_business()
    out = _post(h, bid, "live/purchase", draft={}, said={"lines": [{"item": "sugar", "qty": 50, "unit": "bag"}]}).json()
    assert "code" not in out and out["card"]["ready"] is False
    assert out["tell"]["ask"]["en"].startswith("Please tell me the supplier") and out["tell"]["ask"]["ml"]


def test_yes_saves_exactly_one_bill_and_undo_takes_it_back():
    h, bid = _owner_and_business()
    sup, item, _ = _names(h, bid)
    out = _filled(h, bid, sup, item, rate=2100.5)
    assert "₹2,100.50 per bag" in out["tell"]["read_back"]["en"] and "₹10,502.5" in out["tell"]["read_back"]["en"]
    scr = _screen(out["card"])
    r = _post(h, bid, "live/yes", code=out["code"], heard="yes, save", draft=scr)
    assert r.status_code == 200, r.text
    assert len(_bills(h, bid)) == 1
    assert _post(h, bid, "live/yes", code=out["code"], heard="yes", draft=scr).status_code == 409  # the second yes
    assert len(_bills(h, bid)) == 1
    assert _post(h, bid, "live/undo", code=r.json()["undo_code"]).status_code == 200
    assert _bills(h, bid) == []
    assert _post(h, bid, "live/undo", code=r.json()["undo_code"]).status_code == 409


def test_a_yes_that_must_not_save(monkeypatch):
    h, bid = _owner_and_business()
    sup, item, _ = _names(h, bid)
    out = _filled(h, bid, sup, item)
    scr = _screen(out["card"])
    assert _post(h, bid, "live/yes", code=out["code"], heard="no wait", draft=scr).json()["detail"]["code"] == "not_a_yes"
    changed = {**scr, "lines": [{**scr["lines"][0], "qty": 6}]}
    assert _post(h, bid, "live/yes", code=out["code"], heard="yes", draft=changed).json()["detail"]["code"] == "read_again"
    out = _filled(h, bid, sup, item)
    assert _post(h, bid, "live/yes", code=out["code"], heard="yes").status_code == 409  # no form sent
    first = _filled(h, bid, sup, item)
    second = _filled(h, bid, sup, item, qty=6)
    assert _post(h, bid, "live/yes", code=first["code"], heard="yes", draft=_screen(first["card"])).status_code == 409  # an older read-back
    monkeypatch.setattr(agent_live, "MIN_READ_S", 30.0)
    assert _post(h, bid, "live/yes", code=second["code"], heard="yes", draft=_screen(second["card"])).json()["detail"]["code"] == "read_again"  # too soon
    assert _post(h, bid, "live/yes", code="x" * 20, heard="yes", draft=scr).status_code == 409
    assert _bills(h, bid) == []


def test_an_odd_price_or_a_copy_needs_a_tap():
    h, bid = _owner_and_business()
    sup, item, _ = _names(h, bid)
    out = _filled(h, bid, sup, item, rate=2000)
    assert _post(h, bid, "live/yes", code=out["code"], heard="yes", draft=_screen(out["card"])).status_code == 200
    for rate in (20, 20000):
        odd = _filled(h, bid, sup, item, rate=rate)
        assert "code" not in odd and odd["tell"]["needs_tap"], rate
    same = _filled(h, bid, sup, item, rate=2000)
    assert "code" not in same and _bills(h, bid)[0]["human_id"] in same["tell"]["needs_tap"]  # said before the save
    r = _post(h, bid, "purchase-card/save", **_screen(same["card"]))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "duplicate_purchase"
    assert len(_bills(h, bid)) == 1


def test_undo_is_only_for_a_few_seconds(monkeypatch):
    h, bid = _owner_and_business()
    sup, item, _ = _names(h, bid)
    out = _filled(h, bid, sup, item)
    code = _post(h, bid, "live/yes", code=out["code"], heard="yes", draft=_screen(out["card"])).json()["undo_code"]
    monkeypatch.setattr(agent_live, "UNDO_S", -1)
    assert _post(h, bid, "live/undo", code=code).json()["detail"]["code"] == "too_late"
    assert len(_bills(h, bid)) == 1


def test_a_count_by_voice_and_staff_rights():
    h, bid = _owner_and_business()
    _, item, iid = _names(h, bid)
    staff = _staff_headers(h, bid)
    assert _post(staff, bid, "live/purchase", draft={}, said={"supplier": "x"}).status_code == 403
    out = _post(h, bid, "live/count", item=item, qty=12).json()
    assert "12 bags" in out["tell"]["read_back"]["en"]
    assert _post(staff, bid, "live/yes", code=out["code"], heard="yes").status_code == 409  # another person's code
    out = _post(h, bid, "live/count", item=item, qty=12).json()
    assert _post(h, bid, "live/yes", code=out["code"], heard="അതെ").status_code == 200
    hand = _post(h, bid, "tools/stock_of/call", args={"item": item}).json()["result"]["items"][0]
    assert hand["id"] == iid and hand["current_stock"] == 12 and hand["system_stock"] == 0
    big = _post(h, bid, "live/count", item=item, qty=500).json()
    assert big["code"] is None and big["tell"]["needs_tap"]
    assert _post(h, bid, "live/tap", code=big["tap_code"]).status_code == 200
    # nothing of this shows in the approvals list
    _post(h, bid, "live/count", item=item, qty=13)
    assert client.get(f"/v1/businesses/{bid}/agent/pending", headers=h).json() == []


def _db(fn):
    async def go():
        async with async_session_factory() as db:
            out = await fn(db)
            await db.commit()
            return out
    return asyncio.run(go())


def test_the_daily_limit_counts_by_the_server_clock(monkeypatch):
    seen = {}

    async def key(_k, locked, seconds):
        seen.update(locked=locked, seconds=seconds)
        return "auth_tokens/once"

    monkeypatch.setattr(L, "one_time_key", key)
    monkeypatch.setattr(get_settings(), "google_ai_api_key", "test-key")
    monkeypatch.setattr(get_settings(), "live_voice_model", "gemini-4-live")
    h, bid = _owner_and_business()
    r = _post(h, bid, "live-token").json()
    assert r["on"] and r["seconds_left"] == 1800 and seen["seconds"] == 1800
    assert "test-key" not in str(r) and "Harisree" not in str(r)  # neither the key nor the instructions leave the server
    sid = uuid.UUID(r["session_id"])
    assert _post(h, bid, "live-beat", session_id=str(sid)).json()["seconds_left"] >= 1795  # a talk of a moment costs a moment

    def back(minutes, ms):
        _db(lambda db: db.execute(update(AiUsageLog).where(AiUsageLog.id == sid).values(created_at=datetime.now(timezone.utc) - timedelta(minutes=minutes), latency_ms=ms)))

    monkeypatch.setattr(L, "day_start_utc", lambda _d: datetime.now(timezone.utc) - timedelta(hours=12))  # so the test is right just after midnight too
    back(120, 5 * 60_000)  # the phone slept: only one step is added, not two hours
    assert _post(h, bid, "live-beat", session_id=str(sid)).json()["seconds_left"] == 1800 - 360
    back(0, 30 * 60_000)
    assert _post(h, bid, "live-token").json()["detail"]["code"] == "live_limit"
    staff = _staff_headers(h, bid)
    assert _post(staff, bid, "live-beat", session_id=str(sid)).status_code == 404  # not their talk
    s = _post(staff, bid, "live-token").json()
    assert s["seconds_left"] == 1800  # everyone has their own time
    locked = seen["locked"]
    assert locked["realtimeInputConfig"]["automaticActivityDetection"]["startOfSpeechSensitivity"] == "START_SENSITIVITY_LOW" and locked["sessionResumption"] == {}
    mine = s["session_id"]
    used = {"text_in": 200_000, "audio_in": 100_000, "text_out": 1_000, "audio_out": 10_000}
    back_on = _post(staff, bid, "live-token", session_id=mine, resume="h1").json()  # the line broke: the same talk, not a new one
    assert back_on["session_id"] == mine and seen["locked"]["sessionResumption"] == {"handle": "h1"}
    other = _post(staff, bid, "live-token", session_id=str(sid), resume="h2").json()  # somebody else's talk
    assert other["session_id"] not in (str(sid), mine) and seen["locked"]["sessionResumption"] == {}
    _post(staff, bid, "live-beat", session_id=mine, used=used)
    assert _post(staff, bid, "live-beat", session_id=mine, used={"audio_in": -5}).status_code == 422
    assert L.cost_paise(60_000, None) == 500 and L.cost_paise(600_000, used) == 5170  # Rs 13.50 + 27 + 0.41 + 10.80
    assert L.cost_paise(60_000, {**used, "audio_out": 10**8}) == 1500 and L.cost_paise(60_000, {**used, "text_in": 0, "audio_in": 1, "text_out": 0, "audio_out": 0}) == 45
    names = [f["name"] for f in seen["locked"]["tools"][0]["functionDeclarations"]]
    assert "purchase_form" not in names
    topics = seen["locked"]["tools"][0]["functionDeclarations"][0]["parameters"]["properties"]["topic"]["enum"]
    assert not {"purchases", "suppliers", "prices", "brokers"} & set(topics)


def test_without_a_key_the_app_is_told_to_use_the_old_way(monkeypatch):
    monkeypatch.setattr(get_settings(), "google_ai_api_key", None)
    h, bid = _owner_and_business()
    assert _post(h, bid, "live-token").json() == {"on": False}


def _tip(h, bid, page, **q):
    r = client.get(f"/v1/businesses/{bid}/agent/tip", headers=h, params={"page": page, **q})
    assert r.status_code == 200, r.text
    return r.json()


def test_names_that_sound_the_same_are_matched():
    from app.services.agent_purchase_card import _sounds

    assert _sounds("Shri Krishna Agencies") == _sounds("SREE KRISHNA AGENCIES") != _sounds("SREE KRISHNA TRADING CO")


def test_tips_use_real_numbers_and_never_show_money_to_staff():
    h, bid = _owner_and_business()
    sup, item, iid = _names(h, bid)
    staff = _staff_headers(h, bid)
    assert _tip(h, bid, "home") is None and _tip(h, bid, "elsewhere") is None and _tip(h, bid, "purchases") is None
    client.patch(f"/v1/businesses/{bid}/stock/{iid}/reorder", headers=h, json={"reorder_level": 20})
    client.patch(f"/v1/businesses/{bid}/catalog-items/{iid}", headers=h, json={"reorder_level": 20})
    home = _tip(h, bid, "home")
    assert home["text"] == f"1 item is low. First: {item}." and home["to"].startswith("/purchase/new?items=")
    assert _tip(h, bid, "stock")["text"] == f"{item}: none left, order 20 bags."
    assert _tip(staff, bid, "home")["to"] == "/staff/low-stock"
    assert "never counted" in _tip(h, bid, "item", item_id=iid)["text"]
    c = _post(h, bid, "live/count", item=item, qty=30).json()
    _post(h, bid, "live/yes", code=c["code"], heard="yes")
    assert _tip(h, bid, "item", item_id=iid) is None and _tip(h, bid, "home") is None
    assert _tip(staff, bid, "reports") is None
    other, obid = _owner_and_business()
    assert _tip(other, obid, "item", item_id=iid) is None  # another business
    assert client.get(f"/v1/businesses/{bid}/agent/tip", headers=other, params={"page": "home"}).status_code in (403, 404)


def test_recent_purchases_open_on_the_bills():
    from app.services.agent_loop import quick_plan

    assert quick_plan("Show recent purchases")["args"]["show"] == "bills"
    h, bid = _owner_and_business()
    sup, item, _ = _names(h, bid)
    out = _filled(h, bid, sup, item, rate=2000, qty=5)
    _post(h, bid, "live/yes", code=out["code"], heard="yes", draft=_screen(out["card"]))
    r = _post(h, bid, "tools/report/call", args={"topic": "purchases", "show": "bills"}).json()["result"]
    assert r["open"] == "bills" and r["bills"][0]["title"] == sup and r["bills"][0]["value"] == r["metrics"][0]["value"] == 10000


def _line(h, bid):
    return client.get(f"/v1/businesses/{bid}/trade-purchases/{_bills(h, bid)[0]['id']}", headers=h).json()["lines"][0]


def _say(h, bid, card, **line):
    return _post(h, bid, "live/purchase", draft=_screen(card) if card else {}, said={"no_extras": True, **({"lines": [line]} if line else {})}).json()


def test_both_rates_are_asked_for_and_never_filled_in_quietly():
    h, bid = _owner_and_business()
    sup, item, iid = _names(h, bid)
    bought = _filled(h, bid, sup, item, rate=2050, selling_rate=2180, selling_rate_basis="per_bag")
    assert "purchase rate ₹2,050 per bag, selling rate ₹2,180 per bag" in bought["tell"]["read_back"]["en"]
    assert "selling rate per bag 2,180 രൂപ" in bought["tell"]["read_back"]["ml"]
    assert _post(h, bid, "live/yes", code=bought["code"], heard="yes", draft=_screen(bought["card"])).status_code == 200
    line = _line(h, bid)
    assert float(line["selling_rate"]) == 2180 and float(line["landing_cost"]) == 2050

    out = _post(h, bid, "live/purchase", draft={}, said={"no_extras": True, "supplier": sup, "lines": [{"item": item, "qty": 7, "unit": "bag"}]}).json()
    assert "code" not in out and out["card"]["ready"] is False and out["card"]["lines"][0]["rate"] is None  # the known price is offered, not used
    assert "the purchase rate, the selling rate" in out["tell"]["ask"]["en"]
    assert out["tell"]["lines"][0]["last_time"]["en"] == "Last time: purchase rate ₹2,050 per bag, selling rate ₹2,180 per bag."
    out = _say(h, bid, out["card"], line=1, rate=2060, rate_basis="per_bag")
    assert out["card"]["ready"] is True and "code" not in out and "read_back" not in out["tell"]  # Save works by tap; a spoken yes waits for the answer
    assert out["tell"]["ask"]["en"] == "Please tell me the selling rate."
    out = _say(h, bid, out["card"], line=1, same_selling_rate=True)
    assert out["code"] and out["card"]["lines"][0]["selling_rate"] == 2180
    out = _say(h, bid, out["card"], line=1, no_selling_rate=True)
    assert "no selling rate" in out["tell"]["read_back"]["en"] and out["card"]["lines"][0]["selling_rate"] is None
    assert _post(h, bid, "live/yes", code=out["code"], heard="yes", draft=_screen(out["card"])).status_code == 200
    # a bill without a selling rate keeps the one that is known, and it can be asked for
    assert float(client.get(f"/v1/businesses/{bid}/catalog-items/{iid}", headers=h).json()["last_selling_rate"]) == 2180
    rep = client.post(f"/v1/businesses/{bid}/agent/tools/report/call", headers=h, json={"args": {"topic": "item", "name": item}}).json()["result"]
    assert {m["label"]: m["value"] for m in rep["metrics"]} | {"Purchase rate": 2060, "Selling rate": 2180} == {m["label"]: m["value"] for m in rep["metrics"]}
    assert "Selling rate ₹2,180 a bag" in rep["say"]["en"]


def test_the_same_as_last_time_for_both_and_a_later_correction():
    h, bid = _owner_and_business()
    sup, item, _ = _names(h, bid)
    none = _post(h, bid, "live/purchase", draft={}, said={"no_extras": True, "supplier": sup, "lines": [{"item": item, "qty": 1, "unit": "bag", "same_rate": True, "same_selling_rate": True}]}).json()
    if none["card"]["lines"][0]["hint"]["rate"] is None:
        assert "was never bought here, so there is no last rate" in none["tell"]["missing"][0]
    first = _filled(h, bid, sup, item, rate=2050, selling_rate=2180)
    _post(h, bid, "live/yes", code=first["code"], heard="yes", draft=_screen(first["card"]))
    out = _post(h, bid, "live/purchase", draft={}, said={"no_extras": True, "supplier": sup, "lines": [{"item": item, "qty": 3, "unit": "bag", "same_rate": True, "same_selling_rate": True}]}).json()
    ln = out["card"]["lines"][0]
    assert (ln["rate"], ln["selling_rate"]) == (2050, 2180) and out["code"]
    out = _say(h, bid, out["card"], line=1, selling_rate=2200)
    ln = out["card"]["lines"][0]
    assert (ln["rate"], ln["selling_rate"], ln["same_selling_rate"]) == (2050, 2200, False)
    changed = _screen(out["card"])
    changed["lines"][0]["selling_rate"] = 2300
    assert _post(h, bid, "live/yes", code=out["code"], heard="yes", draft=changed).json()["detail"]["code"] == "read_again"  # changed after the read-back


def test_a_selling_rate_that_looks_wrong_needs_a_tap_or_an_answer():
    h, bid = _owner_and_business()
    sup, item, _ = _names(h, bid)
    for sell, word in ((1900, "lower than the purchase rate"), (12000, "far above the purchase rate")):
        out = _filled(h, bid, sup, item, rate=2050, selling_rate=sell, selling_rate_basis="per_bag")
        assert "code" not in out and word in out["tell"]["needs_tap"] and out["card"]["ready"] is True, sell
    kg = _filled(h, bid, sup, item, rate=2050)["card"]["lines"][0]["kg_per_bag"]
    if kg:
        each = round(2180 / kg, 2)
        asked = _filled(h, bid, sup, item, rate=2050, selling_rate=each)  # only makes sense per kg: ask, do not guess
        assert "code" not in asked and "selling rate is per bag or per kg" in asked["tell"]["ask"]["en"]
        said = _say(h, bid, asked["card"], line=1, selling_rate_basis="per_kg")
        assert said["code"] and f"selling rate ₹{each:.2f} per kg" in said["tell"]["read_back"]["en"]
        _post(h, bid, "live/yes", code=said["code"], heard="yes", draft=_screen(said["card"]))
        assert abs(float(_line(h, bid)["selling_rate"]) - each * kg) < 0.01  # kept per bag, like the purchase form
    for bad in (0, -5, "abc"):
        out = _filled(h, bid, sup, item, rate=2050, selling_rate=bad)
        assert "code" not in out and "selling rate" in out["tell"]["ask"]["en"], bad


def test_prices_do_not_follow_to_another_item_or_unit():
    line = {"item": "RICE A", "catalog_item_id": "1", "qty": 5, "unit": "bag", "rate": 900, "rate_basis": "per bag", "selling_rate": 950, "selling_rate_basis": "per_bag", "no_selling_rate": False}
    m = lambda **said: L.merge_draft({"lines": [line]}, {"lines": [{"line": 1, **said}]})["lines"][0]  # noqa: E731
    other = m(item="OIL")
    assert "rate" not in other and "selling_rate" not in other
    kilos = m(unit="kg", qty=250)
    assert (kilos["qty"], kilos["rate"], kilos["rate_basis"], kilos["selling_rate_basis"]) == (250, 900, "per_bag", "per_bag")  # still the price of a bag: the form works out the kg price
    per_kg = L.merge_draft({"lines": [{**line, "rate": 18, "rate_basis": "per kg"}]}, {"lines": [{"line": 1, "unit": "kg"}]})["lines"][0]
    assert per_kg["rate"] == 18 and per_kg["selling_rate_basis"] == "per_bag"
    assert "selling_rate" not in m(no_selling_rate=True) and m(no_selling_rate=True)["no_selling_rate"] is True
    assert m(selling_rate=960)["selling_rate"] == 960 and "same_selling_rate" not in m(selling_rate=960, same_selling_rate=True)


def test_two_lines_without_an_item_name_stay_two_lines():
    """The real voice once left the names out of one sentence with two items; the second took the place of the first."""
    said = {"lines": [{"item": "", "qty": 15, "unit": "bag", "rate": 1900}, {"qty": 5, "unit": "bag", "rate": 2100}]}
    d = L.merge_draft({}, said)
    assert [x["qty"] for x in d["lines"]] == [15, 5]
    d = L.merge_draft(d, {"lines": [{"line": 1, "item": "KURUVA RICE"}, {"line": 2, "item": "SUGAR"}]})
    assert [(x["item"], x["qty"], x["rate"]) for x in d["lines"]] == [("KURUVA RICE", 15, 1900), ("SUGAR", 5, 2100)]
    d = L.merge_draft(d, {"lines": [{"item": "", "qty": 6}]})  # one correction without a name still means the last line
    assert [x["qty"] for x in d["lines"]] == [15, 6]


@pytest.mark.parametrize("heard,basis", [
    ("at 2,100 rupees per bag, selling 2,200", "per_bag"), ("പർച്ചേസ് റേറ്റ് ചാക്കിന് 1900 രൂപ", "per_bag"), ("അരി 50 കിലോ, ചാക്കിന് ₹1000", "per_bag"),
    ("sugar 42 rupees per kg", "per_kg"), ("കിലോയ്ക്ക് 42 രൂപ", "per_kg"), ("one bag at 2,100", None), ("I bought a bag of sugar at 42", None),
    ("ചാക്കിന് 50 കിലോ, 42 രൂപ", None), ("per bag 2100, that is 42 per kg", None),
])
def test_per_bag_that_was_said_is_not_asked_again(heard, basis):
    got = L.only_what_was_said({"lines": [{"item": "SUGAR", "rate": 1900, "selling_rate": 2000}, {"item": "RICE", "rate": 5, "rate_basis": "per_kg"}]}, heard)["lines"]
    assert (got[0].get("rate_basis"), got[0].get("selling_rate_basis")) == (basis, basis)
    assert got[1]["rate_basis"] == "per_kg"  # what the voice did send stays
