"""Each new report equals its page, a page is its real record, and advice is a fact from the data. Staff get no money anywhere."""
import json
import re
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.business_time import business_today
from app.services.page_facts import record_of, steps_of
from tests.test_live_voice import _names, _post
from tests.test_staff_financial_redaction import _owner_and_business, _staff_headers

client = TestClient(app)
MONEY = re.compile(r'₹|രൂപ|"money"')


def _bill(h, bid, sid, iid, qty=20, rate=2000, days_ago=0, **more):
    day = business_today() - timedelta(days=days_ago)
    line = {"catalog_item_id": iid, "item_name": "x", "qty": qty, "unit": "bag", "landing_cost": rate, "kg_per_unit": 50, "landing_cost_per_kg": str(rate / 50)}
    r = client.post(f"/v1/businesses/{bid}/trade-purchases", headers=h, json={"purchase_date": day.isoformat(), "supplier_id": sid, "lines": [line], "force_duplicate": True, **more})
    assert r.status_code == 201, r.text
    return r.json()


def _shop():
    h, bid = _owner_and_business()
    sup, item, iid = _names(h, bid)
    sid = next(s["id"] for s in client.get(f"/v1/businesses/{bid}/suppliers", headers=h).json() if s["name"] == sup)
    return h, bid, sup, sid, item, iid


def _report(h, bid, **args):
    r = client.post(f"/v1/businesses/{bid}/agent/tools/report/call", headers=h, json={"args": args})
    assert r.status_code == 200, r.text
    return r.json()["result"]


def _tip(h, bid, page, item_id=None, **q):
    r = client.get(f"/v1/businesses/{bid}/agent/tip", headers=h, params={"page": page, **({"item_id": item_id} if item_id else {}), **q})
    assert r.status_code == 200, r.text
    return r.json()


def _values(r):
    return {m["label"]: m["value"] for m in r["metrics"]}


def test_a_bill_a_supplier_and_payments_equal_their_pages():
    h, bid, sup, sid, item, iid = _shop()
    old = _bill(h, bid, sid, iid, qty=10, days_ago=40, payment_days=10)
    new = _bill(h, bid, sid, iid, qty=5, days_ago=1, payment_days=30)
    page = client.get(f"/v1/businesses/{bid}/trade-purchases/{old['id']}", headers=h).json()
    r = _report(h, bid, topic="bill", id=old["id"])
    assert _values(r)["Total"] == pytest.approx(float(page["total_amount"])) and _values(r)["Balance"] == pytest.approx(float(page["total_amount"]) - float(page["paid_amount"] or 0))
    assert r["source"]["to"].endswith(old["id"]) and r["about"] == sup
    assert _report(h, bid, topic="bill", name=old["human_id"])["title"] == r["title"]
    assert _report(h, bid, topic="bill", name=sup)["title"] == f"Bill {new['human_id']}"  # their last one
    assert _report(h, bid, topic="bill", name="bill 99999")["missing"] is True
    sent = _report(h, bid, topic="bill", id=old["id"], show="share")  # opens the bill at its WhatsApp button; the person is chosen by hand
    assert sent["action"] == {"label": "Send the PDF", "to": f"/purchase/detail/{old['id']}#share"} and "choose the person" in sent["say"]["en"]
    owed = float(old["total_amount"]) + float(new["total_amount"])
    assert _values(_report(h, bid, topic="supplier", name=sup))["Balance"] == pytest.approx(owed)
    pay = _values(_report(h, bid, topic="payments"))
    assert pay["To pay"] == pytest.approx(owed) and pay["Late"] == pytest.approx(float(old["total_amount"])) and pay["Bills"] == 2


def test_history_and_moving_stock_answer_from_the_data():
    h, bid, sup, sid, item, iid = _shop()
    _bill(h, bid, sid, iid)
    assert client.post(f"/v1/businesses/{bid}/stock/{iid}/physical-count", headers=h, json={"counted_qty": 30, "idempotency_key": "k1"}).status_code in (200, 201)
    r = _report(h, bid, topic="history", name=item)
    assert r["about"] == item and any("ount" in x["title"] for x in r["rows"])
    for topic in ("history", "category", "supplier", "broker"):
        assert _report(h, bid, topic=topic, name="ZZZQQQ XXWW")["missing"] is True
    for show in ("slow", "fast"):
        assert _report(h, bid, topic="moving", show=show)["say"]["ml"]


def test_a_page_is_its_real_record_and_only_for_who_may_see_it():
    h, bid, sup, sid, item, iid = _shop()
    b = _bill(h, bid, sid, iid)
    staff = _staff_headers(h, bid)
    for route, what, name in ((f"/purchase/detail/{b['id']}", "bill", sup), (f"/supplier/{sid}", "supplier", sup), (f"/catalog/item/{iid}", "item", item)):
        got = _post(h, bid, "page", page="x", route=route).json()
        assert got["page"]["what"] == what and got["page"]["name"] == name and got["facts"], got
        mine = _post(staff, bid, "page", page="x", route=route).json()
        assert not MONEY.search(json.dumps(mine, ensure_ascii=False)), route
    other, obid = _owner_and_business()
    away = _post(other, obid, "page", page="x", route=f"/purchase/detail/{b['id']}").json()
    assert away["facts"] is None and "what" not in away["page"]
    assert _post(h, bid, "page", page="Settings", route="/settings/help").json()["facts"] is None


def test_every_address_with_a_record_is_known():
    i = "0b9f6a52-3c1e-4f1e-9a53-0123456789ab"
    for route, what in ((f"/purchase/edit/{i}", "bill"), (f"/staff/receive/{i}", "bill"), (f"/supplier/{i}", "supplier"), (f"/broker/{i}", "broker"), (f"/catalog/category/{i}", "category"), (f"/stock/{i}/history", "item")):
        assert record_of(route) == (what, i), route
    assert record_of("/purchase/new") is None and steps_of("/purchase/new")


def test_advice_on_a_bill_a_supplier_and_low_stock():
    h, bid, sup, sid, item, iid = _shop()
    b = _bill(h, bid, sid, iid, qty=10, days_ago=40, payment_days=10)
    staff = _staff_headers(h, bid)
    first = _tip(h, bid, "bill", b["id"])
    assert first["text"] == "Ordered 40 days ago, not received yet." and first["to"] == f"/purchase/receive/{b['id']}"
    next_ = _tip(h, bid, "bill", b["id"], closed=first["key"])
    assert next_["text"] == "Balance ₹20,000, 30 days late."
    assert "വൈകി" in _tip(h, bid, "bill", b["id"], closed=first["key"], lang="ml")["text"]
    assert _tip(staff, bid, "bill", b["id"])["to"] == f"/staff/receive/{b['id']}"
    assert _tip(staff, bid, "bill", b["id"], closed=first["key"]) is None and _tip(staff, bid, "supplier", sid) is None
    late = _tip(h, bid, "supplier", sid)
    assert late["text"] == "₹20,000 is late on 1 bill."
    client.patch(f"/v1/businesses/{bid}/catalog-items/{iid}", headers=h, json={"reorder_level": 20})
    assert _tip(h, bid, "supplier", sid, closed=late["key"])["text"].startswith(f"{item} is low, none left")
    low = _tip(h, bid, "low")
    assert low["text"] == f"{item}: last bought 10 bags from {sup}." and low["to"] == f"/purchase/new?items={iid}"
    assert _tip(staff, bid, "low")["to"] == f"/catalog/item/{iid}"


def test_advice_while_a_purchase_is_filled_in():
    h, bid, sup, sid, item, iid = _shop()
    staff = _staff_headers(h, bid)

    def ask(who=h, qty=20, rate=2000, closed=(), lang="en"):
        r = _post(who, bid, "advice", draft={"supplier_id": sid, "lines": [{"catalog_item_id": iid, "qty": qty, "unit": "bag", "rate": rate, "rate_basis": "per bag"}]}, closed=list(closed), lang=lang)
        assert r.status_code == 200, r.text
        return r.json()

    assert ask() is None  # never bought: nothing to say
    for d in (60, 50, 40, 30, 20):
        _bill(h, bid, sid, iid, days_ago=d)
    far = ask(qty=200)
    assert far["text"] == f"{item}: usual is 20 bags. You typed 200."
    assert "200" in ask(qty=200, lang="ml")["text"] and "സാധാരണ" in ask(qty=200, lang="ml")["text"]
    moved = ask(rate=2200)
    assert "₹200 more than last time" in moved["text"]
    assert "still on the way" in ask(rate=2200, closed=[moved["key"]])["text"]
    for q in (200, 20):
        assert not MONEY.search(json.dumps(ask(staff, qty=q, rate=2200), ensure_ascii=False))
    b = _bill(h, bid, sid, iid)
    assert ask()["text"] == f"Bill {b['human_id']} of today already has {b['lines'][0]['item_name']} from this supplier."
    assert _post(h, bid, "advice", draft={"lines": [{"qty": "x"}, 5]}).json() is None


def test_questions_without_an_answer_are_kept_for_the_owner_only():
    h, bid = _owner_and_business()
    staff = _staff_headers(h, bid)
    u = f"/v1/businesses/{bid}/learning/unanswered"
    assert client.post(u, headers=staff, json={"q": "who is the driver, call 98470 12345"}).status_code == 204
    assert client.get(u, headers=staff).status_code == 403
    rows = client.get(u, headers=h).json()
    assert len(rows) == 1 and "98470" not in rows[0]["q"] and "driver" in rows[0]["q"]
    assert client.delete(u, headers=h, params={"id": rows[0]["id"]}).status_code == 204 and client.get(u, headers=h).json() == []


@pytest.mark.parametrize(("said", "topic"), [
    ("What do we owe?", "payments"), ("who do we have to pay", "payments"), ("how much is left to pay", "payments"), ("unpaid bills", "payments"), ("എത്ര രൂപ കൊടുക്കാനുണ്ട്", "payments"),
    ("slow moving stock", "moving"), ("which items are not moving", "moving"), ("fast moving items", "moving"), ("അനങ്ങാത്ത സ്റ്റോക്ക് ഏതാണ്", "moving"), ("bill 12", "bill"), ("show bill number 7", "bill"), ("PUR-2026-0012", "bill"),
])
def test_new_questions_need_no_ai(said, topic):
    from app.services.agent_loop import quick_plan

    assert quick_plan(said)["args"]["topic"] == topic


def test_a_quick_question_about_money_is_refused_to_staff_in_words():
    h, bid, sup, sid, item, iid = _shop()
    _bill(h, bid, sid, iid)
    staff = _staff_headers(h, bid)
    for lang in ("en", "ml"):
        r = client.post(f"/v1/businesses/{bid}/agent/chat", headers=staff, json={"message": "what do we owe", "lang": lang})
        assert r.status_code == 200 and not MONEY.search(r.text) and '"text"' in r.text, r.text


def test_a_name_that_is_not_there_never_gives_another_ones_bill():
    from app.services.name_match import meant

    rows = [("1", "KALPAKA TRADERS")]
    assert not meant("ABC TRADERS", rows) and not meant("MOHAN BROTHERS", rows) and meant("kalpka traders", rows) and meant("kalpka", rows)
    h, bid, sup, sid, item, iid = _shop()
    _bill(h, bid, sid, iid)
    wrong = "ZQX " + sup.split()[-1]
    for topic in ("bill", "supplier", "payments"):
        r = _report(h, bid, topic=topic, name=wrong)
        assert r["missing"] and wrong in r["say"]["en"], r["say"]


def test_supplier_and_deliveries_count_the_same_and_an_old_bill_is_said_apart():
    h, bid, sup, sid, item, iid = _shop()
    _bill(h, bid, sid, iid, days_ago=40)
    _bill(h, bid, sid, iid, days_ago=2)
    assert _values(_report(h, bid, topic="deliveries"))["Waiting"] == 1
    p = _report(h, bid, topic="supplier", name=sup)
    assert _values(p)["To come"] == 1 and "1 old bill was never marked received" in p["say"]["en"]


def test_a_counted_shop_is_not_called_empty():
    h, bid, sup, sid, item, iid = _shop()
    client.post(f"/v1/businesses/{bid}/stock/{iid}/physical-count", headers=h, json={"counted_qty": 37, "idempotency_key": "k9"})
    assert "no stock" not in _report(h, bid, topic="status")["say"]["en"]


@pytest.mark.parametrize(("said", "topic", "name"), [
    ("how much do we owe kalpaka", "payments", "kalpaka"), ("balance of kalpaka traders", "payments", "kalpaka traders"), ("last bill of kalpaka", "bill", "kalpaka"),
    ("when did we last buy sugar", "item", "sugar"), ("what is the last rate of sugar", "item", "sugar"), ("history of sugar", "history", "sugar"), ("sugar history", "history", "sugar"),
])
def test_quick_questions_with_a_name(said, topic, name):
    from app.services.agent_loop import quick_plan

    assert quick_plan(said)["args"] == {"topic": topic, "name": name}


def test_every_page_of_the_app_says_what_it_is():
    """Each address of the app gives its real record, or its name with the guide's steps. Never an error, never another record."""
    from pathlib import Path

    table = (Path(__file__).parents[2] / "web/src/app/routeTable.ts").read_text(encoding="utf-8")
    paths = [p for p in re.findall(r"path: '(/[^']*)'", table) if "*" not in p]
    assert len(paths) > 90
    h, bid, sup, sid, item, iid = _shop()
    b = _bill(h, bid, sid, iid)
    ids = {"purchase": b["id"], "supplier": sid, "item": iid}
    for p in paths:
        kind = "supplier" if "supplier" in p else "purchase" if "purchase" in p or "receive" in p else "item"
        route = re.sub(r":\w+\??", ids[kind], p)
        r = client.post(f"/v1/businesses/{bid}/agent/page", headers=h, json={"page": "Page", "route": route})
        assert r.status_code == 200, (p, r.text)
        page = r.json()["page"]
        assert page, p
        if p in ("/purchase/detail/:id", "/purchase/detail/:purchaseId"):
            assert b["human_id"] in r.text
        if p.startswith("/supplier/:") and p.count("/") == 2:
            assert sup in r.text


@pytest.mark.parametrize("said", ["how much profit did we make", "how much did we sell today to customers", "what is the expiry date of sugar", "ലാഭം എത്ര", "staff salary ethra", "bank balance ethra", "what is the market price of sugar", "sales total today"])
def test_what_is_never_kept_is_not_saved_and_never_a_zero(said, monkeypatch):
    from app.routers import agent_tools as A

    async def lies(messages, tools):  # an AI that would answer from an empty table
        assert not any("sale" in t["name"] for t in tools)
        return {"text": "We made \u20b90.0 profit.", "kind": "answer"}

    async def planner(*_a):
        return lies

    monkeypatch.setattr(A, "get_planner", planner)
    h, bid, *_ = _shop()
    r = client.post(f"/v1/businesses/{bid}/agent/chat", headers=h, json={"message": said})
    assert ("not saved" in r.text or "\u0d38\u0d47\u0d35\u0d4d \u0d1a\u0d46\u0d2f\u0d4d\u0d24\u0d3f\u0d1f\u0d4d\u0d1f\u0d3f\u0d32\u0d4d\u0d32" in r.text) and not re.search(r"\d", r.text), r.text


def test_an_item_the_shop_does_not_have_is_never_the_whole_warehouse(monkeypatch):
    from app.routers import agent_tools as A

    async def whole(messages, tools):
        return {"tool": "report", "args": {"topic": "stock"}, "lang": "en"}

    async def planner(*_a):
        return whole

    monkeypatch.setattr(A, "get_planner", planner)
    h, bid, sup, sid, item, iid = _shop()
    client.post(f"/v1/businesses/{bid}/stock/{iid}/physical-count", headers=h, json={"counted_qty": 37, "idempotency_key": "k8"})
    said = "just guess how much turmeric is there"
    assert "No item is called turmeric" in client.post(f"/v1/businesses/{bid}/agent/chat", headers=h, json={"message": said}).text


def test_the_last_bill_is_not_a_name():
    from app.services.agent_loop import quick_plan

    assert quick_plan("what is the balance of the last bill") is None and quick_plan("last rate of this item") is None


def test_a_plain_word_is_never_an_item_or_a_person():
    from app.services.agent_loop import quick_plan
    from app.services.name_match import thing

    assert thing("list all items with stock") is None and thing("compare sugar and rice stock") == "sugar"
    assert quick_plan("how much do we have to pay on this one") is None


def test_the_stock_of_a_named_thing_is_never_the_whole_warehouse():
    h, bid, sup, sid, item, iid = _shop()
    assert _report(h, bid, topic="stock", name=item)["about"] == item
    assert _report(h, bid, topic="stock", name="turmeric")["missing"] is True
    assert _report(h, bid, topic="stock", name="all")["title"] == "Warehouse stock"


@pytest.mark.parametrize("said,title", [("add a purchase", "New purchase"), ("how to count stock", "Count one item"), ("add a new item", "Add an item"), ("receive goods", "Receive goods"), ("connect chatgpt", "Connected AI"), ("add a user", "Settings"), ("call a supplier", "Search and call"), ("purchase-new", "New purchase")])
def test_the_guide_is_found_by_what_people_say(said, title):
    h, bid, *_ = _shop()
    assert _report(h, bid, topic="how_to", name=said)["title"] == title


def test_delete_is_refused_in_plain_words(monkeypatch):
    from app.routers import agent_tools as A

    async def never(messages, tools):
        raise AssertionError("no AI is needed to refuse")

    async def planner(*_a):
        return never

    monkeypatch.setattr(A, "get_planner", planner)
    h, bid, *_ = _shop()
    r = client.post(f"/v1/businesses/{bid}/agent/chat", headers=h, json={"message": "delete the last bill"})
    assert "I cannot delete anything" in r.text and '"card"' not in r.text


def test_every_report_answers_the_outside_ai():
    """ChatGPT and Claude: every topic gives an answer, an unknown name is said to be not saved, and sales are not there."""
    from app.services.agent_reports import TOPICS
    from tests.connect_help import ai
    from tests.test_mcp import rpc

    h, bid, sup, sid, item, iid = _shop()
    _bill(h, bid, sid, iid, qty=5, days_ago=1)
    k = ai(h, bid)
    of = {"item": item, "sellers": item, "bill": sup, "supplier": sup, "broker": "nobody", "history": item, "how_to": "add a purchase", "category": "General"}
    for topic in TOPICS:
        r = rpc(k, "tools/call", {"name": "report", "arguments": {"topic": topic, **({"name": of[topic]} if topic in of else {})}}).json()["result"]
        assert not r["isError"] and json.loads(r["content"][0]["text"])["answer"], (topic, r)
    for topic in ("item", "supplier", "broker", "bill", "category"):
        said = rpc(k, "tools/call", {"name": "report", "arguments": {"topic": topic, "name": "ZZQ 99999"}}).json()["result"]["content"][0]["text"]
        assert "No " in json.loads(said)["answer"] and "\u20b9" not in said, said
    assert "error" in rpc(k, "tools/call", {"name": "sales_summary", "arguments": {}}).json()


def test_list_them_gives_the_names_not_only_a_total():
    from app.services.agent_loop import quick_plan

    h, bid, sup, sid, item, iid = _shop()
    client.post(f"/v1/businesses/{bid}/stock/{iid}/physical-count", headers=h, json={"counted_qty": 37, "idempotency_key": "l1"})
    for q, show in (("list all suppliers", "suppliers"), ("list the brokers", "brokers"), ("list all items with stock", "items"), ("show me all items", "items"), ("supplier list", "suppliers"), ("list all categories", "categories"), ("സപ്ലയർ ലിസ്റ്റ്", "suppliers")):
        assert quick_plan(q) == {"tool": "report", "args": {"topic": "lists", "show": show}}, q
    assert quick_plan("show the items to order") is None and quick_plan("show low stock items")["args"]["topic"] == "low_stock"
    got = _report(h, bid, topic="lists", show="items")
    assert [(r["title"], r["value"], r["unit"]) for r in got["rows"]] == [(item, 37, "bags")] and "37 bags" in got["say"]["en"]
    assert _report(h, bid, topic="stock", show="items")["rows"] == got["rows"]
    pages = client.get(f"/v1/businesses/{bid}/suppliers", headers=h).json()
    s = _report(h, bid, topic="lists", show="suppliers")
    assert sorted(r["title"] for r in s["rows"]) == sorted(p["name"] for p in pages) and s["rows"][0]["to"].startswith("/supplier/")
    assert _report(h, bid, topic="lists", show="brokers")["say"]["en"] == "No broker is saved in Harisree."
    assert _report(h, bid, topic="lists", show="categories")["rows"] and _report(h, bid, topic="lists", show="subcategories")["rows"]
    for i in range(51):
        client.post(f"/v1/businesses/{bid}/suppliers", headers=h, json={"name": f"Zed Traders {i}", "location": "Kochi", "phone": f"98470123{i:02d}"})
    s = _report(h, bid, topic="lists", show="suppliers")
    assert len(s["rows"]) == 50 and s["more"] == len(pages) + 1 and "984701" not in json.dumps(s)
    staff = _report(_staff_headers(h, bid), bid, topic="lists", show="suppliers")
    assert staff["rows"] and "to" not in staff["rows"][0] and "\u20b9" not in json.dumps(staff, ensure_ascii=False)


def test_how_to_and_who_counted_need_no_ai():
    from app.services.agent_loop import quick_plan

    for q, key in (("how to connect chatgpt", "connected-ai"), ("How do I add a purchase?", "purchase-new"), ("how can I receive goods", "receive"), ("how do i count stock", "item")):
        assert quick_plan(q) == {"tool": "report", "args": {"topic": "how_to", "name": key}}, q
    for q in ("how do we owe", "how many bags", "how is the shop doing now friend"):
        assert (quick_plan(q) or {"args": {}})["args"].get("topic") != "how_to", q
    assert quick_plan("did ravi count today") == {"tool": "report", "args": {"topic": "staff", "period": "today", "name": "ravi"}}
    assert quick_plan("did we count today") is None and quick_plan("did anyone count today") is None
    h, bid, *_ = _shop()
    said = _report(h, bid, topic="staff", name="ravi", period="today")
    assert "ravi" in said["say"]["en"].lower() and said.get("missing", True), said
