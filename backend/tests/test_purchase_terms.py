"""A purchase by voice: broker, payment days, discount, commission and freight, asked once, never filled in quietly, always read out."""
import time
import uuid

from tests.test_item_checks import _setup, client
from tests.test_live_voice import _screen as _draft


def _shop():
    h, bid, sup, sid, cat = _setup()
    name = f"JEERA{uuid.uuid4().hex[:5].upper()} 30 KG"
    r = client.post(f"/v1/businesses/{bid}/catalog-items", headers=h, json={"category_id": cat, "name": name, "default_unit": "bag", "default_kg_per_bag": 30, "default_supplier_ids": [sid]})
    assert r.status_code in (200, 201), r.text
    b = client.post(f"/v1/businesses/{bid}/brokers", headers=h, json={"name": f"Ravi {uuid.uuid4().hex[:6]}", "commission_type": "percent", "commission_value": 1.5}).json()
    return h, bid, sup, sid, name, b


def _say(h, bid, card, **said):
    r = client.post(f"/v1/businesses/{bid}/agent/live/purchase", headers=h, json={"draft": _draft(card) if card else {}, "said": said})
    assert r.status_code == 200, r.text
    return r.json()


def _basic(sup, name, **line):
    return {"supplier": sup, "lines": [{"item": name, "qty": 10, "unit": "bag", "rate": 1000, "rate_basis": "per_bag", "no_selling_rate": True, **line}]}


def test_extras_are_asked_once_together_then_read_back():
    h, bid, sup, _sid, name, b = _shop()
    one = _say(h, bid, None, **_basic(sup, name))
    assert one["tell"]["ask_once"]["en"].startswith("Any broker, payment days, discount or commission?") and "code" not in one and "read_back" not in one["tell"]
    two = _say(h, bid, one["card"], no_extras=True)
    assert "ask_once" not in two["tell"] and two["code"] and two["card"]["total"] == 10000
    # everything in one sentence: not asked at all, and all of it is read out
    r = _say(h, bid, None, **_basic(sup, name), broker=b["name"], commission=2, commission_per="bag", payment_days=7, discount=1, freight=300, invoice_number="A-77")
    text = r["tell"]["read_back"]["en"]
    for part in (f"roker {b['name']}", "commission ₹2 a bag", "payment in 7 days", "discount 1 percent, ₹100", "freight ₹300", "invoice A-77"):
        assert part in text, text
    assert r["card"]["total"] == 10000 - 100 + 300 + 20 and "₹10,220" in text
    assert "ശതമാനം" in r["tell"]["read_back"]["ml"] and b["name"] in r["tell"]["read_back"]["ml"]


def test_a_commission_without_its_kind_is_asked_never_guessed():
    h, bid, sup, _sid, name, b = _shop()
    r = _say(h, bid, None, **_basic(sup, name), broker=b["name"], commission=5)
    assert "code" not in r and [i["field"] for i in r["card"]["issues"]] == ["commission"] and r["card"]["commission_said"] == 5
    # the voice adds "percent" although nobody said it: left open. Said in Malayalam: taken.
    url, said = f"/v1/businesses/{bid}/agent/live/purchase", {**_basic(sup, name), "broker": b["name"], "commission": 5, "commission_per": "percent"}
    for heard, open_ in (("broker Ravi, commission 5, payment after 15 days", 5), ("കമ്മീഷൻ അഞ്ച് ശതമാനം", None), ("commission five percent", None), ("", None)):
        c = client.post(url, headers=h, json={"draft": {}, "said": said, "heard": heard}).json()["card"]
        assert c["commission_said"] == open_, heard
    r = _say(h, bid, r["card"], commission_per="kg")
    assert r["card"]["terms"]["commission_mode"] == "flat_kg" and r["card"]["total"] == 10000 + 5 * 300
    r = _say(h, bid, r["card"], commission=6)  # "make it 6": in the same way
    assert r["card"]["terms"]["commission_money"] == 6 and r["card"]["total"] == 11800
    r = _say(h, bid, r["card"], commission=500, commission_per="bill")
    assert r["card"]["total"] == 10500 and "commission ₹500 for the bill" in r["tell"]["read_back"]["en"]
    r = _say(h, bid, r["card"], commission=3, commission_per="box")  # no boxes on it: it would count for nothing
    assert "code" not in r and "boxes" in r["card"]["issues"][0]["message"]
    r = _say(h, bid, r["card"], clear=["commission", "broker"])
    assert r["card"]["total"] == 10000 and r["card"]["terms"]["broker_id"] is None and r["code"]


def test_discount_in_rupees_and_silly_numbers():
    h, bid, sup, _sid, name, _b = _shop()
    r = _say(h, bid, None, **_basic(sup, name), discount_rupees=200)
    assert r["card"]["terms"]["discount"] == 2 and r["card"]["total"] == 9800 and "₹200" in r["tell"]["read_back"]["en"]
    assert _say(h, bid, r["card"], discount=150)["card"]["issues"][0]["field"] == "discount"
    assert _say(h, bid, r["card"], discount_rupees=99999)["card"]["ready"] is False
    assert _say(h, bid, r["card"], payment_days=4000)["card"]["issues"][0]["field"] == "payment_days"
    assert _say(h, bid, r["card"], lines=[{"line": 1, "add_qty": 5}])["card"]["lines"][0]["qty"] == 15


def test_last_terms_are_offered_and_only_added_when_agreed():
    h, bid, sup, _sid, name, b = _shop()
    r = _say(h, bid, None, **_basic(sup, name), broker=b["name"], commission=1, commission_per="percent", payment_days=14)
    time.sleep(1.1)
    ok = client.post(f"/v1/businesses/{bid}/agent/live/yes", headers=h, json={"code": r["code"], "heard": "yes save it", "draft": _draft(r["card"])})
    assert ok.status_code == 200, ok.text
    p = client.get(f"/v1/businesses/{bid}/trade-purchases/{ok.json()['purchase_id']}", headers=h).json()
    assert (p["payment_days"], float(p["commission_percent"]), p["broker_id"]) == (14, 1.0, b["id"])
    r = _say(h, bid, None, **_basic(sup, name, qty=3))
    assert r["card"]["terms"]["payment_days"] is None and r["card"]["terms"]["broker_id"] is None and r["card"]["total"] == 3000
    assert b["name"] in r["tell"]["ask_once"]["en"] and "14 days" in r["tell"]["ask_once"]["en"] and "1 percent" in r["tell"]["ask_once"]["en"]
    r = _say(h, bid, r["card"], same_terms=True)
    assert r["card"]["terms"]["payment_days"] == 14 and r["card"]["total"] == 3030 and r["code"]
    # another broker: not the first one's commission
    c = client.post(f"/v1/businesses/{bid}/brokers", headers=h, json={"name": f"Suresh {uuid.uuid4().hex[:6]}"}).json()
    r = _say(h, bid, None, **_basic(sup, name, qty=4), broker=c["name"])
    assert not r["card"]["terms"]["commission_percent"] and "commission" not in r["tell"]["read_back"]["en"]
    # a similar bill is said before the save, and cannot be saved by a yes
    r = _say(h, bid, None, **_basic(sup, name), broker=b["name"], commission=1, commission_per="percent", payment_days=14)
    assert r["card"]["similar"]["bill"] == p["human_id"] and p["human_id"] in r["tell"]["needs_tap"] and "code" not in r


def test_an_unknown_broker_or_supplier_is_offered_as_new():
    h, bid, sup, _sid, name, _b = _shop()
    r = _say(h, bid, None, **_basic(sup, name), broker="Zacharias")
    assert r["tell"]["make_new"]["what"] == "broker" and "Zacharias" in r["tell"]["make_new"]["en"] and "code" not in r
    r = _say(h, bid, None, **_basic("Quixote Traders", name))
    assert r["tell"]["make_new"]["what"] == "supplier"


def test_a_number_for_a_broker_and_other_changes():
    h, bid, sup, sid, _name, b = _shop()
    url = f"/v1/businesses/{bid}/agent/live/change"
    ask = client.post(url, headers=h, json={"action": "edit_broker", "said": {"broker": b["name"]}}).json()
    assert "What should change?" in ask["tell"]["ask"]["en"]
    r = client.post(url, headers=h, json={"action": "edit_broker", "said": {"broker": b["name"], "phone": "98470 12345"}}).json()
    assert "9 8 4 7 0 1 2 3 4 5" in r["tell"]["read_back"]["en"] and b["name"] in r["tell"]["read_back"]["en"]
    time.sleep(1.1)
    ok = client.post(f"/v1/businesses/{bid}/agent/live/yes", headers=h, json={"code": r["code"], "heard": "yes", "draft": r["card"]["values"]})
    assert ok.status_code == 200, ok.text
    now = next(x for x in client.get(f"/v1/businesses/{bid}/brokers", headers=h).json() if x["id"] == b["id"])
    assert now["phone"] == "9847012345" and float(now["commission_value"]) == 1.5  # nothing else is touched
    assert client.post(url, headers=h, json={"action": "edit_broker", "said": {"broker": b["name"], "phone": "98"}}).json()["card"]["issues"][0]["field"] == "phone"
    r = client.post(f"/v1/businesses/{bid}/agent/change-card/save", headers=h, json={"action": "edit_supplier", "draft": {"supplier": sup, "supplier_id": sid, "payment_days": 15, "place": "Kochi"}})
    assert r.status_code == 200, r.text
    s = client.get(f"/v1/businesses/{bid}/suppliers/{sid}", headers=h).json()
    assert s["default_payment_days"] == 15 and s["location"] == "Kochi"
    # and it is offered in the next purchase
    r = _say(h, bid, None, supplier=sup, lines=[])
    assert r["card"]["offer"]["payment_days"] == 15 and r["card"]["terms"]["payment_days"] is None


def test_how_many_there_really_are():
    h, bid, _sup, _sid, _name, _b = _shop()
    call = lambda **a: client.post(f"/v1/businesses/{bid}/agent/tools/report/call", headers=h, json={"args": a}).json()["result"]  # noqa: E731
    n = {m["label"]: m["value"] for m in call(topic="lists")["metrics"]}
    real = lambda path: len(client.get(f"/v1/businesses/{bid}/{path}", headers=h).json())  # noqa: E731
    assert n["Suppliers"] == real("suppliers") >= 1 and n["Brokers"] == real("brokers") >= 1 and n["Items"] >= 1
    s = call(topic="suppliers")
    assert s["say"]["en"].startswith(f"There {'is' if n['Suppliers'] == 1 else 'are'} {n['Suppliers']} supplier")
    from app.services.agent_loop import quick_plan

    for text in ("how many suppliers do we have", "How many brokers?", "how many items are there in the shop"):
        assert quick_plan(text)["args"]["topic"] == "lists", text


def test_one_useful_fact_before_saving_only_from_real_bills_and_said_once():
    h, bid, sup, _sid, name, _b = _shop()
    r = _say(h, bid, None, **_basic(sup, name), no_extras=True)
    assert "tip" not in r["tell"]  # never bought: nothing to compare with
    time.sleep(1.1)  # a yes in the same moment does not count
    saved = client.post(f"/v1/businesses/{bid}/agent/live/yes", headers=h, json={"code": r["code"], "heard": "yes save", "draft": _draft(r["card"])})
    assert saved.status_code == 200, saved.text
    dearer = _say(h, bid, None, **_basic(sup, name, qty=7, rate=1200), no_extras=True)
    assert "₹200 more than last time" in dearer["tell"]["tip"]["en"] and "കൂടുതൽ" in dearer["tell"]["tip"]["ml"]
    assert "read_back" in dearer["tell"] and dearer["code"]
    draft = {**_draft(dearer["card"]), "tip": dearer["card"]["tip"]}
    more = client.post(f"/v1/businesses/{bid}/agent/live/purchase", headers=h, json={"draft": draft, "said": {"payment_days": 5}}).json()
    assert "tip" not in more["tell"] and more["card"]["tip"]  # said already, still on the screen
    same = _say(h, bid, None, **_basic(sup, name, qty=7), no_extras=True)
    assert "10 bags" in same["tell"]["tip"]["en"] and "still on the way" in same["tell"]["tip"]["en"]
