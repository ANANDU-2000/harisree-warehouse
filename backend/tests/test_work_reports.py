"""Staff, alerts and status answers: the right people see them, the numbers match, other days and charts work."""

from datetime import timedelta

import pytest

from app.services.agent_loop import quick_plan
from app.services.business_time import business_today
from tests.test_clear_alerts import Team
from tests.test_stock_in_hand import client


def ask(t, who, **args):
    return client.post(f"{t.base}/agent/tools/report/call", headers=who, json={"args": args})


def out(t, who, **args):
    r = ask(t, who, **args)
    assert r.status_code == 200, r.text
    return r.json()["result"]


@pytest.fixture(scope="module")
def t():
    t = Team(reorder=80)
    t.bought(100)
    t.count(100)
    t.by(t.staff, t.count, 60)
    return t


def test_the_owner_sees_everyone_and_staff_only_themselves(t):
    r = out(t, t.owner, topic="staff")
    names = [x["title"] for x in r["rows"]]
    assert names.count("Staff Redact") == 2 and "work" in r["title"].lower()
    counted = next(x for x in r["rows"] if x["title"] == "Staff Redact" and x["value"])
    assert counted["sub"] == "1 count" and counted["text"]
    assert "Not counted: Staff Redact" in r["say"]["en"]  # the manager did not
    mine = out(t, t.staff, topic="staff")
    assert mine["title"] == "Your work" and "you did 1 count" in mine["say"]["en"]
    assert len(mine["rows"]) == 1 and mine["rows"][0]["title"] == "Rice Bag" and mine["rows"][0]["sub"] == "Counted: 60"
    assert out(t, t.staff, topic="staff", name="me")["title"] == "Your work"
    assert ask(t, t.staff, topic="staff", name="Somebody Else").status_code == 403


def test_one_person_by_name_and_an_unknown_name(t):
    r = ask(t, t.owner, topic="staff", name="Ramesh")
    assert r.status_code == 200 and r.json()["result"]["missing"] is True and "Staff Redact" in r.text  # a plain answer, with who is there
    assert ask(t, t.owner, topic="staff", name="Staff").status_code == 422  # two people: asks which one


def test_alerts_are_the_askers_own(t):
    r = out(t, t.owner, topic="alerts")
    assert "40 pieces sold or missing: Rice Bag" in [x["title"] for x in r["rows"]]
    assert r["metrics"][2] == {"label": "Sold or missing", "value": 1, "kind": "count", "tone": "bad"}
    assert sum(b["value"] for b in r["bars"]["items"]) == r["metrics"][0]["value"]
    assert "missing" not in str(out(t, t.staff, topic="alerts")["rows"])


def test_status_has_money_for_the_owner_only(t):
    r = out(t, t.owner, topic="status")
    assert r["metrics"][0] == {"label": "Bought", "value": 10000.0, "kind": "money"}
    assert "bought for ₹10,000, 1 item counted, 1 delivery received, 1 low. Most: Rice Bag, 40 pieces sold or missing." in r["say"]["en"]
    s = out(t, t.staff, topic="status")
    assert "₹" not in str(s) and '"money"' not in str(s).replace("'", '"') and "People who worked" not in str(s)


def test_other_days_give_the_same_total_as_the_purchase_answer(t):
    day = business_today()
    a, b = (day - timedelta(days=9)).isoformat(), day.isoformat()
    r = out(t, t.owner, topic="purchases", date_from=a, date_to=b)
    assert r["dates"] == {"key": "custom", "from": a, "to": b} and r["again"] == {"topic": "purchases"}
    assert len(r["trend"]["points"]) == 10 and sum(p["value"] for p in r["trend"]["points"]) == r["metrics"][0]["value"] == 10000
    before = out(t, t.owner, topic="purchases", period="last_month")
    assert before["dates"]["key"] == "last_month" and "bars" not in before
    assert "dates" not in out(t, t.owner, topic="stock")


def test_the_chart_asked_for_only_when_it_makes_sense(t):
    assert "chart" not in out(t, t.owner, topic="purchases", chart="pie")["bars"]  # one item is not a share of anything
    r = out(t, t.owner, topic="staff", chart="pie")
    assert r["bars"]["chart"] == "pie" and r["open"] == "bars"
    assert out(t, t.owner, topic="purchases", chart="line")["trend"]["chart"] == "line"
    sold = out(t, t.owner, topic="sold", chart="pie")
    assert "bars" not in sold  # bags, kg and boxes are never added together


def test_plain_questions_need_no_ai():
    for q, topic in (("How is the shop today?", "status"), ("What did the staff do today?", "staff"), ("What did I do today?", "staff"), ("Who has not counted?", "staff"), ("What went wrong this week?", "alerts")):
        assert quick_plan(q)["args"]["topic"] == topic, q
    assert quick_plan("What did Ravi do today?") is None
