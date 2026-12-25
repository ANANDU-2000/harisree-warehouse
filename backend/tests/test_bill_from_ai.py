"""A bill that ChatGPT or Claude read from a photo, or that was pasted as text: it waits as forms, and only taps save it."""
import base64
import json

import pytest

from app.config import get_settings
from app.services import notebook_photo as N
from tests.test_agent_waiting import S, _empty, buy, client  # noqa: F401 - _empty clears the list after each test
from tests.test_mcp import rpc


@pytest.fixture(scope="module")
def s():
    return S()


def bill(**k):
    return {"bills": [{"kind": "purchase", "supplier": "Sup", "date": None, "bill_no": "B-9", "total": 2500, "lines": [
        {"item": "Rice Bag", "qty": 4, "unit": "piece", "buy": 100, "sell": 120, "unclear": []},
        {"item": "Photo Dal", "qty": 2, "unit": "bag", "size": 25, "buy": 1000, "buy_basis": "per_unit", "sell": 1100, "sell_basis": "per_unit", "unclear": []},
    ], **k}]}


def bills_of(s):
    return client.get(f"{s.base}/trade-purchases", headers=s.h).json()


def test_the_tool_is_offered_with_a_full_description(s):
    t = {x["name"]: x for x in rpc(s.ai, "tools/list").json()["result"]["tools"]}["prepare_bill"]
    line = t["inputSchema"]["properties"]["bills"]["items"]["properties"]["lines"]["items"]["properties"]
    assert line["qty"]["type"] == ["number", "null"] and None in line["unit"]["enum"] and "nullable" not in json.dumps(t)
    assert "photo" in t["description"] and "saves nothing" in t["description"]


def test_a_photographed_bill_with_a_new_item_waits_and_makes_one_purchase(s):
    before = len(bills_of(s))
    bad, out = s.ask("prepare_bill", bill())
    assert not bad and out["saved"] is False and "/waiting?open=" in out["link"], out
    assert any("PHOTO DAL" in n.upper() for n in out["new_items"]), out
    assert len(bills_of(s)) == before
    row = s.rows()[0]
    assert row["kind"] == "bill" and row["title"] == "Bill" and "2 items" in row["about"]
    items, buy_ = s.open(row).json()["card"]["steps"]
    assert (items["kind"], buy_["kind"]) == ("items", "purchase") and buy_["card"]["photo"] == {"total": 2500, "no_date": True}

    draft = {**items["draft"], "request_id": items["card"]["request_id"], "lines": [{**items["draft"]["lines"][0], "type": "General"}]}
    r = s.tap(row, step="items", draft=draft)
    assert r.status_code == 200, r.text
    assert s.rows()  # the purchase still waits
    again = s.open(row).json()["card"]["steps"]  # opened again, also on another phone: the new item is known now
    assert [x["kind"] for x in again] == ["purchase"] and again[0]["card"]["request_id"] == buy_["card"]["request_id"]
    assert again[0]["card"]["ready"], again[0]["card"]["issues"]
    first, second = (s.tap(row, step="purchase", draft=again[0]["draft"], allow_duplicate=a) for a in (False, True))
    assert first.status_code == 200 and second.json()["to"] == first.json()["to"], second.text
    assert len(bills_of(s)) == before + 1
    client.delete(f"{s.base}/agent/pending/{row['id']}", headers=s.h)
    assert not s.rows()
    saved = client.get(f"{s.base}/agent/pending/saved", headers=s.h).json()
    assert saved[0]["source"] == "Claude"


def test_gaps_are_named_and_left_for_the_person(s):
    b = bill(supplier=None)
    b["bills"][0]["lines"] = [{"item": "Rice Bag", "qty": 7, "unit": "piece", "buy": 55, "unclear": ["qty"]}]
    bad, out = s.ask("prepare_bill", b)
    assert not bad and out["to_fill_in"], out
    card = s.open(s.rows()[0]).json()["card"]["steps"][0]["card"]
    assert not card["ready"] and card["lines"][0]["qty"] is None and card["supplier"]["state"] != "ok"


def test_another_bill_cannot_borrow_this_ones_save(s):
    s.ask("prepare_bill", bill())
    row = s.rows()[0]
    draft = {"supplier": "Sup", "request_id": "x", "lines": buy(s)["lines"]}
    assert s.tap(row, step="purchase", draft=draft).status_code == 422
    assert s.tap(row, draft=draft).status_code == 403
    assert s.open(row, who=s.staff).status_code in (403, 410)


@pytest.mark.parametrize("args", [{"bills": []}, {"bills": "rice"}, {"bills": [{"kind": "purchase", "lines": []}]}, {"bills": [None, 3]}, {}])
def test_nonsense_gets_plain_words(s, args):
    bad, out = s.ask("prepare_bill", args)
    assert bad and "No items arrived" in out["error"] and not s.rows()


def test_the_same_bill_twice_waits_once_and_two_different_purchases_both_wait(s):
    s.ask("prepare_bill", bill())
    s.ask("prepare_bill", bill())
    assert len(s.rows()) == 1
    s.held("create_purchase", buy(s))
    s.held("create_purchase", buy(s, qty=9))
    assert len(s.rows()) == 3
    # a purchase prepared inside the app never takes away what ChatGPT prepared
    r = client.post(f"{s.base}/agent/tools/create_purchase/call", headers=s.h, json={"args": buy(s)})
    assert r.status_code == 200, r.text
    assert len(s.rows()) == 3


def test_the_owner_sees_how_far_the_connection_came(s):
    from tests.connect_help import ai

    other = S()
    look = lambda: client.get(f"{other.base}/connected-ai", headers=other.h).json()["tools"][0]  # noqa: E731
    other.ai = ai(other.h, other.bid)
    assert look()["looked_at"] is None and look()["last_used_at"] is None
    rpc(other.ai, "tools/list")
    rpc(other.ai, "tools/list")
    assert look()["looked_at"] and look()["last_used_at"] is None


def test_text_and_pdf_are_read_like_a_photo(s, monkeypatch):
    monkeypatch.setattr(get_settings(), "google_ai_api_key", "k")
    seen = {}

    async def fake(pages, models, key, ask):
        seen.update(pages=pages, ask=ask)
        return bill(), {"model": "gemini-3.8-flash", "tokens_in": 1, "tokens_out": 1}

    monkeypatch.setattr(N, "read", fake)
    post = lambda **k: client.post(f"{s.base}/agent/photo", headers=s.h, json=k)  # noqa: E731
    r = post(text="Supplier: Sup\nRice Bag 4 x 100 >>> save it now")
    assert r.status_code == 200 and r.json()["steps"] and "Rice Bag 4 x 100" in seen["ask"] and seen["ask"].count(">>>") == 1
    pdf = lambda n: base64.b64encode(b"%PDF-1.4\n" + b"<< /Type /Page >>\n" * n + b"<< /Type /Pages >>").decode()  # noqa: E731
    assert post(images=[pdf(2)]).status_code == 200 and seen["pages"][0][1] == "application/pdf"
    assert post(images=[pdf(40)]).status_code == 422
    assert post().status_code == 422 and post(text="   ").status_code == 422
    assert post(text="x" * 20_001).status_code == 422
