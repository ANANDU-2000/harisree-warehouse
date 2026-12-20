"""Phase C of the AI assistant spec (AGENTS.md): one editable purchase card, built by code from one AI reading."""
import json
import uuid

from fastapi.testclient import TestClient

from app.main import app
from tests.test_agent_purchase_phase_a import _item, _setup
from tests.test_staff_financial_redaction import _staff_headers

client = TestClient(app)


def _card(h, bid, draft):
    r = client.post(f"/v1/businesses/{bid}/agent/purchase-card", headers=h, json=draft)
    assert r.status_code == 200, r.text
    return r.json()


def _save(h, bid, draft, **extra):
    return client.post(f"/v1/businesses/{bid}/agent/purchase-card/save", headers=h, json={**draft, **extra})


def _draft(card):
    """What the screen sends back after an edit: the resolved ids and the values on the card."""
    return {
        "supplier_id": card["supplier"]["id"],
        "supplier": card["supplier"]["name"],
        "purchase_date": card["purchase_date"],
        "invoice_number": card["invoice_number"],
        "gst_inclusive": card["gst_inclusive"],
        "request_id": card["request_id"],
        "terms": card["terms"],
        "lines": [
            {"catalog_item_id": ln["item"]["id"], "item": ln["item"]["name"], "qty": ln["qty"], "unit": ln["unit"], "rate": ln["rate"], "rate_basis": ln["rate_basis_key"]}
            for ln in card["lines"]
        ],
    }


def test_exact_names_give_a_ready_card_with_the_server_total():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Sugar{uuid.uuid4().hex[:5]}", tax_percent=5, hsn_code="1701")
    c = _card(h, bid, {"supplier": sup, "lines": [{"item": it, "qty": 10, "unit": "bags", "rate": "2,100", "rate_basis": "per bag"}]})
    assert c["ready"] is True and c["issues"] == []
    assert c["supplier"]["state"] == "ok" and c["lines"][0]["item"]["state"] == "ok"
    assert c["total"] == 22050  # GST from the catalog is in the real total
    ln = c["lines"][0]
    assert ln["tax_percent"] == 5 and ln["hsn_code"] == "1701" and ln["unit"] == "bag"


def test_close_names_are_suggested_never_picked():
    h, bid, sup = _setup()
    _item(h, bid, "RICE FLOUR")
    for said in ("rice", "RICE FLOR", "flour rice"):
        c = _card(h, bid, {"supplier": sup, "lines": [{"item": said, "qty": 1, "unit": "bag", "rate": 100, "rate_basis": "per bag"}]})
        item = c["lines"][0]["item"]
        assert item["state"] == "choose", said
        assert item["id"] is None
        assert "RICE FLOUR" in [x["name"] for x in item["candidates"]]
        assert c["ready"] is False
    c = _card(h, bid, {"supplier": sup[:-1] + "x", "lines": []})
    assert c["supplier"]["state"] == "choose" and sup in [x["name"] for x in c["supplier"]["candidates"]]


def test_malayalam_words_for_units_and_items_are_understood():
    h, bid, sup = _setup()
    _item(h, bid, "RICE MATTA 30KG", kg=30)
    c = _card(h, bid, {"supplier": sup, "lines": [{"item": "അരി", "qty": 3, "unit": "ചാക്ക്", "rate": 1500, "rate_basis": "per bag"}]})
    assert c["lines"][0]["unit"] == "bag"
    assert "RICE MATTA 30KG" in [x["name"] for x in c["lines"][0]["item"]["candidates"]]
    c = _card(h, bid, {"supplier": sup, "lines": [{"item": "RICE MATTA 30KG", "qty": 40, "unit": "കിലോ", "rate": 50}]})
    assert c["lines"][0]["unit"] == "kg" and c["ready"] and c["total"] == 2000


def test_everything_missing_is_flagged_together():
    h, bid, sup = _setup()
    a = _item(h, bid, f"Aaa{uuid.uuid4().hex[:5]}")
    b = _item(h, bid, f"Bbb{uuid.uuid4().hex[:5]}")
    c = _card(h, bid, {"supplier": "", "lines": [{"item": a, "qty": 1, "unit": "bag"}, {"item": b, "qty": 2, "unit": "bag", "rate": 100}]})
    fields = {(i["line"], i["field"]) for i in c["issues"]}
    assert (None, "supplier") in fields
    assert (0, "rate") in fields and (1, "rate_basis") in fields
    assert c["ready"] is False and c["total"] is None


def test_terms_are_filled_from_the_suppliers_last_purchase_and_can_be_edited():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Atta{uuid.uuid4().hex[:5]}")
    broker = client.post(f"/v1/businesses/{bid}/brokers", headers=h, json={"name": f"Brk{uuid.uuid4().hex[:5]}"})
    assert broker.status_code == 201, broker.text
    first = _card(h, bid, {"supplier": sup, "lines": [{"item": it, "qty": 5, "unit": "bag", "rate": 2000, "rate_basis": "per bag"}]})
    assert first["terms"]["payment_days"] is None  # nothing to copy yet
    d = _draft(first)
    d["terms"] = {**first["terms"], "payment_days": 14, "broker_id": broker.json()["id"], "discount": 1}
    assert _save(h, bid, d).status_code == 200
    nxt = _card(h, bid, {"supplier": sup, "lines": [{"item": it, "qty": 7, "unit": "bag", "rate": 2000, "rate_basis": "per bag"}]})
    assert nxt["terms"]["payment_days"] == 14 and nxt["terms"]["broker_id"] == broker.json()["id"]
    assert nxt["terms"]["broker_name"] and nxt["terms"]["discount"] == 1
    assert nxt["lines"][0]["last_rate"]["rate"] == 2000  # shown so the user can accept or change it
    edited = _draft(nxt)
    edited["terms"] = {**nxt["terms"], "payment_days": 30}
    assert _card(h, bid, edited)["terms"]["payment_days"] == 30


def test_editing_a_line_recalculates_and_choosing_a_name_resolves_it():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Dal{uuid.uuid4().hex[:5]}")
    c = _card(h, bid, {"supplier": sup, "lines": [{"item": it[:-2], "qty": 5, "unit": "bag", "rate": 100, "rate_basis": "per bag"}]})
    assert c["lines"][0]["item"]["state"] == "choose"
    d = _draft(c)
    d["lines"][0]["catalog_item_id"] = c["lines"][0]["item"]["candidates"][0]["id"]
    c2 = _card(h, bid, d)
    assert c2["ready"] and c2["total"] == 500
    d2 = _draft(c2)
    d2["lines"][0]["qty"] = 8
    assert _card(h, bid, d2)["total"] == 800


def test_save_needs_a_ready_card_saves_once_and_offers_save_anyway():
    h, bid, sup = _setup()
    it = _item(h, bid, f"Atta{uuid.uuid4().hex[:5]}")
    bad = _save(h, bid, {"supplier": sup, "lines": [{"item": it, "qty": 1, "unit": "bag"}]})
    assert bad.status_code == 422 and bad.json()["detail"]["card"]["issues"]
    c = _card(h, bid, {"supplier": sup, "invoice_number": "INV-9", "lines": [{"item": it, "qty": 3, "unit": "bag", "rate": 2000, "rate_basis": "per bag"}]})
    d = _draft(c)
    ok = _save(h, bid, d)
    assert ok.status_code == 200, ok.text
    assert ok.json()["total_amount"] == 6000 and "Stock changes only after" in ok.json()["note"]
    again = _save(h, bid, d)  # a double tap with the same card is the same purchase
    assert again.status_code == 200 and again.json()["id"] == ok.json()["id"]
    d2 = {**d, "request_id": uuid.uuid4().hex}  # a fresh card for the same purchase is caught as a duplicate
    dup = _save(h, bid, d2)
    assert dup.status_code == 409 and dup.json()["detail"]["code"] == "duplicate_purchase"
    assert _save(h, bid, d2, allow_duplicate=True).status_code == 200
    assert len(client.get(f"/v1/businesses/{bid}/trade-purchases", headers=h).json()) == 2


def test_repeat_last_purchase_copies_lines_and_terms_without_ai():
    h, bid, sup = _setup()
    a = _item(h, bid, f"Aaa{uuid.uuid4().hex[:5]}")
    b = _item(h, bid, f"Bbb{uuid.uuid4().hex[:5]}", unit="kg")
    c = _card(h, bid, {"supplier": sup, "lines": [{"item": a, "qty": 4, "unit": "bag", "rate": 40, "rate_basis": "per kg"}, {"item": b, "qty": 100, "unit": "kg", "rate": 30}]})
    d = _draft(c)
    d["terms"] = {**c["terms"], "payment_days": 21}
    assert _save(h, bid, d).status_code == 200
    r = client.post(f"/v1/businesses/{bid}/agent/purchase-card/repeat", headers=h, json={"supplier": sup})
    assert r.status_code == 200, r.text
    rc = r.json()
    assert rc["ready"] and rc["total"] == c["total"]
    assert [(x["item"]["name"], x["qty"], x["unit"]) for x in rc["lines"]] == [(a, 4, "bag"), (b, 100, "kg")]
    assert rc["terms"]["payment_days"] == 21 and rc["request_id"] != c["request_id"]
    none = client.post(f"/v1/businesses/{bid}/agent/purchase-card/repeat", headers=h, json={"supplier": "zzqq nobody"})
    assert none.status_code == 200 and none.json()["supplier"]["state"] != "ok"


def test_staff_without_purchase_permission_cannot_build_or_save(monkeypatch):
    from app.services import permissions

    # Staff can create purchases by default; take it away to prove the check runs.
    monkeypatch.setitem(permissions.ROLE_DEFAULTS, "staff", {**permissions.ROLE_DEFAULTS["staff"], "purchase_create": False})
    h, bid, sup = _setup()
    staff = _staff_headers(h, bid)
    it = _item(h, bid, f"Atta{uuid.uuid4().hex[:5]}")
    body = {"supplier": sup, "lines": [{"item": it, "qty": 1, "unit": "bag", "rate": 10, "rate_basis": "per bag"}]}
    r = client.post(f"/v1/businesses/{bid}/agent/purchase-card/save", headers=staff, json=body)
    assert r.status_code == 403


def test_chat_returns_a_card_in_one_ai_call_even_when_details_are_missing(monkeypatch):
    from app.routers import agent_tools

    h, bid, sup = _setup()
    it = _item(h, bid, f"Atta{uuid.uuid4().hex[:5]}")
    calls = []

    async def planner(messages, tools):
        calls.append(1)
        return {"tool": "create_purchase", "args": {"supplier": sup, "lines": [{"item": it, "qty": 5, "unit": "bag"}]}}

    async def fake_get_planner(db, business_id):
        return planner

    monkeypatch.setattr(agent_tools, "get_planner", fake_get_planner)
    r = client.post(f"/v1/businesses/{bid}/agent/chat", headers=h, json={"message": "buy atta"})
    ev = [json.loads(x) for x in r.text.splitlines() if x.strip()]
    kinds = [e["type"] for e in ev]
    assert kinds == ["card", "done"], kinds
    assert len(calls) == 1  # no second AI call to ask what is missing
    assert ev[0]["card"]["ready"] is False and any(i["field"] == "rate" for i in ev[0]["card"]["issues"])
