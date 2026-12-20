import asyncio
from datetime import date

from app.services import ai_reports as ar

FACTS = {
    "period": "week", "label": "01 Dec to 07 Dec 2026", "date_from": "2026-12-01", "date_to": "2026-12-07",
    "purchases": {"deals": 4, "total": 125000.0}, "previous": {"deals": 3, "total": 100000.0}, "change_percent": 25.0,
    "top_items": [{"name": "Toor Dal", "total": 60000.0}], "top_suppliers": [{"name": "Sri Traders", "total": 80000.0}],
    "pending_deliveries": 2, "low_stock": {"count": 3, "items": ["Rice", "Oil", "Sugar"]},
}


def test_period_ranges():
    wed = date(2026, 12, 16)  # a Wednesday
    assert ar.period_range("day", wed)[:2] == (date(2026, 12, 15),) * 2
    assert ar.period_range("week", wed)[:2] == (date(2026, 12, 7), date(2026, 12, 13))  # Mon-Sun, last full week
    assert ar.period_range("month", wed)[:2] == (date(2026, 11, 1), date(2026, 11, 30))
    assert ar.period_range("month", date(2027, 1, 1))[:2] == (date(2026, 12, 1), date(2026, 12, 31))
    assert ar.previous_range("month", date(2026, 11, 1), date(2026, 11, 30)) == (date(2026, 10, 1), date(2026, 10, 31))
    assert ar.previous_range("week", date(2026, 12, 7), date(2026, 12, 13)) == (date(2026, 11, 30), date(2026, 12, 6))


def test_template_uses_only_the_facts():
    r = ar.template_report(FACTS)
    assert "4 purchases" in r["headline"] and "₹1,25,000" not in r["headline"] and "125,000" in r["headline"]
    assert "25% more" in r["summary"] and "Toor Dal" in r["summary"] and r["actions"]
    empty = {**FACTS, "purchases": {"deals": 0, "total": 0.0}, "top_items": [], "top_suppliers": [], "pending_deliveries": 0,
             "low_stock": {"count": 0, "items": []}}
    assert "no purchases" in ar.template_report(empty)["headline"]


def test_numbers_must_be_grounded():
    assert ar.numbers_are_grounded("4 purchases worth ₹125,000, up 25%", FACTS)
    assert ar.numbers_are_grounded("3 items are low", FACTS)
    assert not ar.numbers_are_grounded("Purchases were ₹130,000", FACTS)  # invented figure
    assert not ar.numbers_are_grounded("Up 40% on last week", FACTS)


def test_write_report_falls_back_when_ai_invents_numbers(monkeypatch):
    async def bad(prompt, **kw):
        return {"headline": "Sales hit ₹999,999", "summary": "Great week", "actions": []}, {}

    async def good(prompt, **kw):
        return {"headline": "4 purchases, ₹125,000", "summary": "Up 25% on the week before.", "actions": ["Reorder Rice"]}, {}

    import app.services.llm_failover as lf

    monkeypatch.setattr(lf, "extract_json_with_failover", bad)
    out, ai = asyncio.run(ar.write_report(None, "b", FACTS))
    assert ai is False and "4 purchases" in out["headline"]  # template
    monkeypatch.setattr(lf, "extract_json_with_failover", good)
    out, ai = asyncio.run(ar.write_report(None, "b", FACTS))
    assert ai is True and out["actions"] == ["Reorder Rice"]

    async def boom(prompt, **kw):
        raise RuntimeError("provider down")

    monkeypatch.setattr(lf, "extract_json_with_failover", boom)
    assert asyncio.run(ar.write_report(None, "b", FACTS))[1] is False


def test_ai_report_endpoint_empty_business_and_permissions(monkeypatch):
    from tests.test_agent_tools_router import _owner_and_business, client
    import app.services.llm_failover as lf

    async def none(prompt, **kw):
        return None, {}

    monkeypatch.setattr(lf, "extract_json_with_failover", none)
    h, bid = _owner_and_business()
    r = client.get(f"/v1/businesses/{bid}/reports/ai-report?period=week", headers=h)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["ai_written"] is False and j["facts"]["period"] == "week" and "no purchases" in j["headline"]
    assert client.get(f"/v1/businesses/{bid}/reports/ai-report?period=year", headers=h).status_code == 422
    other, _ = _owner_and_business()
    assert client.get(f"/v1/businesses/{bid}/reports/ai-report?period=week", headers=other).status_code == 403
