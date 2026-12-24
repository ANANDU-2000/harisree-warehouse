"""What is learned from the bills: true facts, honest scores, no prices for staff."""
import asyncio
import uuid
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.database import async_session_factory
from app.main import app
from app.models.owner_ops import AiUsageLog
from app.services import buying_memory as B
from app.services import learned_words as W
from app.services.business_time import business_today
from tests.test_staff_financial_redaction import _owner_and_business, _staff_headers

client = TestClient(app)
D0 = date(2026, 1, 1)
A, C, BR = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()


def _row(day, supplier=A, buy=2000.0, qty=50, kg=50.0, unit="bag"):
    return B.Row(uuid.UUID(int=1), uuid.uuid4(), "PUR", D0 + timedelta(days=day), D0, supplier, None, qty, unit, kg, buy, None)


# ---- the learning itself

def test_replay_only_uses_the_past_and_counts_like_by_hand():
    seen = ["a", "a", "b", "b", "b"]
    looked = []
    rule = {"last": lambda past: looked.append(list(past)) or past[-1]}
    # guesses: a=a yes, a=b no, b=b yes, b=b yes
    assert B.replay(seen, rule, str, B._same) == ("last", 3, 4)
    assert looked == [seen[:1], seen[:2], seen[:3], seen[:4]]


def test_the_rule_that_is_right_takes_over():
    seen = list("aaaa") + list("bcbcbcbcbcbc")
    rules = {"always_a": lambda p: "a", "two_back": lambda p: p[-2] if len(p) > 1 else p[-1]}
    assert B.replay(seen, rules, str, B._same)[0] == "two_back"


def test_below_five_bills_it_makes_no_guess():
    m = B.learn([_row(i * 9) for i in range(4)])
    assert m == {"learning": True, "bills": 4, "need": 5}


def test_a_steady_item():
    m = B.learn([_row(i * 9, buy=2000 + i * 10) for i in range(6)])
    assert m["supplier"] == A and m["score"]["supplier"] == {"rule": "mostly_lately", "right": 5, "of": 5}
    assert m["every_days"] == 9 and m["due_on"] == (D0 + timedelta(days=54)).isoformat()
    assert m["qty"] == {"qty": 50, "unit": "bag"}
    assert (m["price"]["low"], m["price"]["high"]) == (2010, 2050)


def test_a_new_supplier_wins_in_time():
    rows = [_row(i * 10, A) for i in range(8)] + [_row(200 + i * 10, C) for i in range(6)]
    assert B.learn(rows)["supplier"] == C


def test_a_typing_mistake_teaches_nothing():
    rows = [_row(i * 9) for i in range(6)]
    m = B.learn([*rows[:3], _row(28, buy=20000.0), _row(29, buy=20.0), *rows[3:]])
    assert (m["price"]["low"], m["price"]["high"]) == (2000, 2000) and m["bills"] == 6


def test_bag_sizes_are_compared_per_kg():
    rows = [_row(i * 9, buy=1000.0, kg=25.0) for i in range(5)] + [_row(60, buy=2000.0, kg=50.0)]
    p = B.learn(rows)["price"]
    assert (p["low"], p["high"], p["way"]) == (2000, 2000, "same")


# ---- the same through the app

class Shop:
    def __init__(self):
        self.h, self.bid = _owner_and_business()
        u = uuid.uuid4().hex[:5]
        self.cid = self.post("item-categories", name=f"Rice {u}")["id"]
        self.tid = self.get(f"item-categories/{self.cid}/category-types")[0]["id"]
        self.sree = self.post("suppliers", name="Sree Krishna", phone="9876501234")["id"]
        self.kal = self.post("suppliers", name="Kalpaka Mill", phone="9876505678")["id"]
        self.ravi = self.post("brokers", name="Ravi", phone="9123456780", commission_type="percent", commission_value=1)["id"]
        self.item = self.new_item("JAYA UNDA 50KG")

    def new_item(self, name):
        return self.post("catalog-items", category_id=self.cid, type_id=self.tid, name=name, default_unit="bag", default_kg_per_bag=50, default_supplier_ids=[self.sree])["id"]

    def get(self, path, h=None, **params):
        r = client.get(f"/v1/businesses/{self.bid}/{path}", headers=h or self.h, params=params)
        assert r.status_code == 200, r.text
        return r.json()

    def post(self, path, h=None, **body):
        r = client.post(f"/v1/businesses/{self.bid}/{path}", headers=h or self.h, json=body)
        assert r.status_code in (200, 201), r.text
        return r.json()

    def buy(self, days_ago, rate=2000, sell=None, supplier=None, broker=None, item=None, qty=50):
        line = {"catalog_item_id": item or self.item, "item_name": "x", "qty": qty, "unit": "BAG", "landing_cost": str(rate), "kg_per_unit": "50", "landing_cost_per_kg": str(rate / 50), "tax_percent": "0"}
        if sell:
            line["selling_cost"] = str(sell)
        return self.post("trade-purchases", purchase_date=(business_today() - timedelta(days=days_ago)).isoformat(), supplier_id=supplier or self.sree, broker_id=broker, lines=[line], force_duplicate=True)

    def memory(self, h=None, **q):
        return self.get(f"catalog-items/{self.item}/buying-memory", h, **q)


@pytest.fixture()
def shop():
    return Shop()


def _has(x, bad):
    return bool(bad & x.keys()) or any(_has(v, bad) for v in x.values()) if isinstance(x, dict) else any(_has(v, bad) for v in x) if isinstance(x, list) else False


MONEY = {"buy", "sell", "price", "cheaper", "purchase_rate", "landing_cost", "selling_rate", "selling_cost", "total_amount", "last_purchase_price", "landing_cost_per_kg", "line_total"}


def test_last_time_is_the_real_bill(shop):
    assert shop.memory()["last"] is None
    shop.buy(20, 1950, supplier=shop.kal)
    shop.buy(5, 2050, sell=2180, broker=shop.ravi, qty=40)
    m = shop.memory()
    last = m["last"]
    assert (last["buy"], last["sell"], last["qty"], last["unit"], last["received"]) == (2050, 2180, 40, "bag", None)
    assert last["booked"] == (business_today() - timedelta(days=5)).isoformat()
    assert last["supplier"] == {"id": shop.sree, "name": "Sree Krishna", "phone": "9876501234"} and last["broker"]["phone"] == "9123456780"
    assert m["cheaper"]["buy"] == 1950 and m["cheaper"]["supplier"]["id"] == shop.kal
    assert m["usual"]["learning"] and m["usual"]["bills"] == 2 and len(m["recent"]) == 2
    assert shop.memory(supplier_id=shop.kal)["last"]["buy"] == 1950  # what this supplier took last time


def test_edited_and_deleted_bills_do_not_teach(shop):
    shop.buy(9, 2000)
    bad = shop.buy(2, 2500, supplier=shop.kal)
    assert shop.memory()["last"]["buy"] == 2500
    r = client.delete(f"/v1/businesses/{shop.bid}/trade-purchases/{bad['id']}", headers=shop.h)
    assert r.status_code in (200, 204), r.text
    m = shop.memory()
    assert m["last"]["buy"] == 2000 and len(m["recent"]) == 1


def test_staff_get_people_and_dates_but_no_price(shop):
    for i in range(6):
        shop.buy(60 - i * 9, 2000 + i, sell=2200, broker=shop.ravi)
    staff = _staff_headers(shop.h, shop.bid)
    m = shop.memory(staff)
    assert m["last"]["supplier"]["phone"] == "9876501234" and m["usual"]["supplier"]["name"] == "Sree Krishna"
    found = shop.get("search", staff, q="jaya")
    it = found["catalog_items"][0]
    assert it["sellers"][0]["phone"] == "9876501234" and it["last"]["broker"]["phone"] == "9123456780"
    sup = shop.get("search", staff, q="sree kri")["suppliers"][0]
    assert sup["phone"] and sup["items"][0]["name"] == "JAYA UNDA 50KG"
    for got in (m, found, sup, shop.get(f"learning/suppliers/{shop.sree}/items", staff), shop.get(f"learning/types/{shop.tid}", staff), shop.get("learning", staff),
                shop.get("trade-purchases/last-defaults", staff, catalog_item_id=shop.item)):
        assert not _has(got, MONEY), got
    assert shop.memory()["usual"]["price"]["high"] == 2005
    assert shop.get("trade-purchases/last-defaults", catalog_item_id=shop.item)["purchase_rate"]


def test_search_by_subcategory_word_and_broker(shop):
    shop.buy(3, supplier=shop.kal, broker=shop.ravi)
    out = shop.get("search", q="ari")  # rice in Malayalam
    assert out["catalog_items"][0]["name"] == "JAYA UNDA 50KG" and out["catalog_items"][0]["sellers"][0]["name"] == "Kalpaka Mill"
    out = shop.get("search", q="rice")
    assert any(t["sellers"] and t["sellers"][0]["phone"] == "9876505678" for t in out["catalog_subcategories"])
    assert shop.get("search", q="ravi")["brokers"][0]["items"][0]["qty"] == 50


def test_a_new_item_learns_from_its_subcategory(shop):
    shop.buy(9)
    shop.buy(5, supplier=shop.kal)
    shop.buy(2, supplier=shop.kal)
    g = shop.get(f"learning/types/{shop.tid}")
    assert [(s["name"], s["bills"]) for s in g["suppliers"]] == [("Kalpaka Mill", 2), ("Sree Krishna", 1)] and g["unit"] == "bag"


def test_a_word_is_learned_after_two_times_and_can_be_removed(shop):
    shop.new_item("OTHER THING")
    ask = lambda: [x["id"] for x in shop.get("search", q="ponnari")["catalog_items"][:1]]  # noqa: E731
    say = lambda w="ponnari": shop.post("learning/words", word=w, item_id=shop.item)["times"]  # noqa: E731
    assert say("jaya") == 0 and say("ab") == 0
    assert say() == 1 and not shop.get("learning")["words"][0]["on"]
    assert say("  Ponnari ") == 2 and ask() == [shop.item]
    w = shop.get("learning")["words"][0]
    assert (w["word"], w["item"], w["on"]) == ("ponnari", "JAYA UNDA 50KG", True)
    staff = _staff_headers(shop.h, shop.bid)
    url = f"/v1/businesses/{shop.bid}/learning/words/{w['id']}"
    assert client.delete(url, headers=staff).status_code == 403
    assert client.delete(url, headers=shop.h).status_code == 204 and shop.get("learning")["words"] == []


def test_word_meanings():
    assert W.meanings("suger") == ["suger", "sugar"]
    assert W.meanings("പഞ്ചസാര m30") == ["പഞ്ചസാര m30", "sugar m30"]
    assert W.meanings("Chakkara") == ["chakkara", "jaggery", "sugar"]
    assert W.meanings("rice") == ["rice"]


def test_the_same_supplier_typed_twice_is_pointed_out(shop):
    assert shop.get("learning")["twins"] == []
    shop.post("suppliers", name="SHRI KRISHNA", phone="9000000001")
    t = shop.get("learning")["twins"]
    assert len(t) == 1 and {p["name"] for p in t[0]["people"]} == {"Sree Krishna", "SHRI KRISHNA"}


def test_due_only_when_the_guess_is_good_and_nothing_is_coming(shop):
    async def due():
        async with async_session_factory() as db:
            return await B.due(db, uuid.UUID(shop.bid), business_today())
    for i in range(6):
        shop.buy(55 - i * 9)  # the last one was 10 days ago, every 9 days
    assert asyncio.run(due()) == []  # still on the way
    B._LEARNED.clear()
    from sqlalchemy import update

    from app.models import TradePurchase
    from app.models.trade_purchase import utcnow

    async def arrive():
        async with async_session_factory() as db:
            await db.execute(update(TradePurchase).where(TradePurchase.business_id == uuid.UUID(shop.bid)).values(stock_committed_at=utcnow()))
            await db.commit()
    asyncio.run(arrive())
    d = asyncio.run(due())
    assert [(x["every_days"], x["since"], x["late"]) for x in d] == [(9, 10, 1)]


def _ask(shop, h=None, **args):
    r = client.post(f"/v1/businesses/{shop.bid}/agent/tools/report/call", headers=h or shop.h, json={"args": args})
    assert r.status_code == 200, r.text
    return r.json()["result"]


def test_who_sells_it_and_call(shop):
    shop.buy(9, supplier=shop.kal)
    shop.buy(3, broker=shop.ravi, qty=30)
    shop.buy(2, broker=shop.ravi, qty=40)
    staff = _staff_headers(shop.h, shop.bid)
    for said in ("jaya unda", "Rice", "ari", "അരി"):
        out = _ask(shop, staff, topic="sellers", name=said)
        assert out["calls"][0] == {"role": "Supplier", "id": shop.sree, "name": "Sree Krishna", "phone": "9876501234"}, said
        assert "Sree Krishna usually sells" in out["say"]["en"] and "40 bags" in out["say"]["en"] and out["calls"][-1]["name"] == "Ravi"
        assert not _has(out, MONEY) and "₹" not in str(out)
    assert _ask(shop, staff, topic="sellers", name="shri krishna")["calls"][0]["phone"] == "9876501234"
    assert _ask(shop, topic="sellers", name="ravi")["calls"] == [{"role": "Broker", "id": shop.ravi, "name": "Ravi", "phone": "9123456780"}]
    assert "No purchase of cement" in _ask(shop, topic="sellers", name="cement")["say"]["en"]
    assert _ask(shop, topic="item", name="JAYA UNDA 50KG")["calls"][0]["name"] == "Sree Krishna"


@pytest.mark.parametrize(("said", "name"), [("Who sells sugar?", "sugar"), ("call the rice supplier", "rice"), ("call Sree Krishna", "sree krishna"), ("phone number of Ravi", "ravi"), ("Ravi phone number", "ravi")])
def test_plain_questions_need_no_ai(said, name):
    from app.services.agent_loop import quick_plan

    assert quick_plan(said) == {"tool": "report", "args": {"topic": "sellers", "name": name}}


def test_tips_come_one_after_the_other(shop):
    shop.buy(5)
    path, seen, texts = "agent/tip", [], []
    while t := shop.get(path, page="item", item_id=shop.item, closed=",".join(seen)):
        seen.append(t["key"])
        texts.append((t["text"], t.get("to")))
        assert len(seen) < 6
    assert texts[-1] == ("Usual supplier: Sree Krishna.", "tel:9876501234") and len(texts) == 2
    shop.post("suppliers", name="Shri Krishna", phone="9000000001")
    assert "same supplier" in shop.get(path, page="home")["text"]


# ---- AI limits

def _spend(bid, paise, user="x", ms=0):
    async def go():
        async with async_session_factory() as db:
            db.add(AiUsageLog(business_id=uuid.UUID(bid), feature="live_voice", endpoint=f"live:{user}", provider="gemini", latency_ms=ms, cost_estimate_paise=paise))
            await db.commit()
    asyncio.run(go())


def test_limits_and_usage(shop, monkeypatch):
    from app.routers import agent_live
    from app.services import llm_failover

    async def keys(*a, **k):
        return {"gemini": "test"}

    async def key(*a, **k):
        return "one-time"
    monkeypatch.setattr(llm_failover, "resolve_provider_keys", keys)
    monkeypatch.setattr(agent_live.L, "one_time_key", key)
    staff = _staff_headers(shop.h, shop.bid)
    limits = f"/v1/businesses/{shop.bid}/ai-usage/limits"
    assert client.put(limits, headers=staff, json={"minutes_per_day": 1, "rupees_per_month": 1}).status_code == 403
    u = shop.get("ai-usage")
    assert u["limits"] == {"minutes_per_day": 30, "rupees_per_month": 12000} and u["can_edit"]
    assert client.put(limits, headers=shop.h, json={"minutes_per_day": 20, "rupees_per_month": 100}).json()["minutes_per_day"] == 20
    start = lambda: client.post(f"/v1/businesses/{shop.bid}/agent/live-token", headers=shop.h, json={})  # noqa: E731
    r = start()
    assert r.status_code == 200 and r.json()["seconds_left"] == 1200
    _spend(shop.bid, 8500, ms=60_000)
    assert start().status_code == 200
    kinds = lambda: [n["title"] for n in client.get(f"/v1/businesses/{shop.bid}/notifications", headers=shop.h).json() if n["kind"] == "ai_limit"]  # noqa: E731
    assert len(kinds()) == 1
    _spend(shop.bid, 9000)
    r = start()
    assert r.status_code == 429 and "monthly" in r.json()["detail"]["message"]
    assert len(kinds()) == 2 and start().status_code == 429 and len(kinds()) == 2
    u = shop.get("ai-usage")
    assert u["rupees"]["month"] >= 175 and len(u["people"]) == 2
    s = shop.get("ai-usage", staff)
    assert "people" not in s and "rupees" not in s and not s["can_edit"]
