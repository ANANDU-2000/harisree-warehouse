"""How far AI may go: every action has a level, deletes and money need a tap, and all that is missing is asked together."""
import json
import time

import pytest

from app.routers import agent_live as LIVE
from app.routers.agent_tools import REGISTRY
from app.routers.agent_waiting import BILL, WORDS
from app.services import agent_records as R
from app.services import ai_risk, must_have
from tests.test_agent_waiting import S, _empty, client  # noqa: F401
from tests.test_mcp import rpc


@pytest.fixture(scope="module")
def s():
    return S()


def test_every_action_has_a_level_and_words():
    writes = {n for n, t in REGISTRY._tools.items() if t.writes} | set(R.ACTIONS) | {BILL}
    assert writes <= set(ai_risk.LEVELS), writes - set(ai_risk.LEVELS)
    assert writes - {"create_sale", "record_sale_payment"} <= set(WORDS)
    assert set(R.ACTIONS) <= set(must_have.MUST)
    for a in ai_risk.LEVELS:
        if a.startswith(("delete_", "cancel_", "edit_purchase", "supplier_payment", "adjust_stock")):
            assert ai_risk.level(a) == ai_risk.HIGH and not ai_risk.by_voice(a)
    assert ai_risk.level("delete_user") == ai_risk.NEVER and not ai_risk.by_tap("change_settings")
    assert {t for t in LIVE.VOICE_TOOLS.values() if t != "change" and not ai_risk.by_voice(t)} == set()


def test_no_ai_tool_touches_users_keys_or_settings():
    names = " ".join(REGISTRY._tools)
    assert not any(w in names for w in ("user", "password", "key", "setting", "credential", "wipe"))


@pytest.mark.parametrize("action", sorted(set(R.ACTIONS) - {"tell_owner"}))  # the owner has nobody to tell: see test_alert_rules
def test_an_empty_form_asks_for_everything_at_once(s, action):
    card = s.form(action, {})
    asked = {i["field"] for i in card["issues"]}
    assert {f for f, _n, _q in must_have.MUST[action]} <= asked and not card["ready"], card["issues"]


def make(s, what, name):
    path = {"supplier": "suppliers", "broker": "brokers", "category": "item-categories"}[what]
    r = client.post(f"{s.base}/{path}", headers=s.h, json={"name": name})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


@pytest.mark.parametrize("what", ["supplier", "broker", "category"])
def test_delete_needs_the_button_and_works_once(s, what):
    name = f"Gone {what}"
    make(s, what, name)
    r = client.post(f"{s.base}/agent/live/change", headers=s.h, json={"action": f"delete_{what}", "said": {what: name.lower()}}).json()
    assert "code" not in r and "press Delete" in r["tell"]["needs_tap"] and "cannot be undone" in r["card"]["warning"], r
    body = {"action": f"delete_{what}", "draft": r["card"]["values"]}
    ok = client.post(f"{s.base}/agent/change-card/save", headers=s.h, json=body)
    assert ok.status_code == 200 and "is deleted" in ok.json()["say"]["en"], ok.text
    assert client.post(f"{s.base}/agent/change-card/save", headers=s.h, json=body).status_code == 422


def test_what_is_used_is_never_deleted(s):
    s.buy(qty=1)
    category = client.get(f"{s.base}/item-categories", headers=s.h).json()[0]["name"]
    for what, name, words in (("supplier", "Sup", "with this supplier"), ("item", "Rice Bag", "It is on"), ("category", category, "in it")):
        card = s.form(f"delete_{what}", {what: name})
        assert not card["ready"] and words in card["issues"][0]["message"], card["issues"]
        assert s.save(card).status_code == 422


def test_staff_and_managers_cannot_delete_by_ai(s):
    r = client.post(f"{s.base}/agent/change-card", headers=s.staff, json={"action": "delete_supplier", "draft": {"supplier": "Sup"}})
    assert r.status_code == 403


def test_chatgpt_can_only_ask_for_a_delete(s):
    sid = make(s, "supplier", "Chat Gone")
    bad, out = s.ask("delete_supplier", {"supplier": "Chat Gone"})
    assert not bad and out["saved"] is False, out
    there = lambda: sid in client.get(f"{s.base}/suppliers", headers=s.h).text  # noqa: E731
    assert there()
    row = s.rows()[0]
    assert row["title"] == "Supplier to delete"
    assert s.tap(row, draft=s.open(row).json()["card"]["values"]).status_code == 200 and not there()


def test_chatgpt_is_told_what_a_record_must_have(s):
    t = {x["name"]: x["description"] for x in rpc(s.ai, "tools/list").json()["result"]["tools"]}
    assert "Must have: supplier, item, quantity" in t["create_purchase"]
    bad, out = s.ask("supplier_payment", {})
    assert bad and "Which bill" in out["error"] and "How much was paid" in out["error"]


def test_goods_received_are_read_out_and_saved_by_a_yes(s, monkeypatch):
    monkeypatch.setattr(LIVE, "MIN_READ_S", 0)
    pid = s.buy(qty=10)[0]
    no = s.bill(pid)["human_id"]
    r = client.post(f"{s.base}/agent/live/change", headers=s.h, json={"action": "receive_goods", "said": {"bill": no, "all_received": True}}).json()
    said = r["tell"].get("read_back", {}).get("en", "")
    assert no in said and "10 received" in said, json.dumps(r["tell"])
    time.sleep(0.01)
    ok = client.post(f"{s.base}/agent/live/yes", headers=s.h, json={"code": r["code"], "heard": "yes", "draft": r["card"]["values"]})
    assert ok.status_code == 200, ok.text
    assert s.bill(pid)["delivery_status"] == "stock_committed"
