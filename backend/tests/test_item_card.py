"""New items by voice, chat and photo: what is asked, what is saved, and what staff may not see."""

import pytest

from app.routers import agent_live
from tests.test_staff_financial_redaction import _staff_headers
from tests.test_stock_in_hand import Shop, client


@pytest.fixture(autouse=True)
def _fast(monkeypatch):
    monkeypatch.setattr(agent_live, "MIN_READ_S", 0.0)


class S(Shop):
    def __init__(self):
        super().__init__()
        cats = self.req("GET", "/item-categories")
        self.cat = cats[0]["id"]
        self.sub = self.post(f"/item-categories/{self.cat}/category-types", {"name": "Boiled Rice"})["id"]
        self.post(f"/item-categories/{self.cat}/category-types", {"name": "Raw Rice"})
        self.old = self.post("/catalog-items", {"category_id": self.cat, "type_id": self.sub, "name": "KOLAM RICE 25KG", "default_unit": "bag", "default_kg_per_bag": 25, "default_supplier_ids": [self.sup]})["id"]
        self.staff = _staff_headers(self.h, self.bid)

    def form(self, said, draft=None, who=None):
        r = client.post(f"{self.base}/agent/live/items", headers=who or self.h, json={"draft": draft or {}, "said": said})
        assert r.status_code == 200, r.text
        return r.json()

    def yes(self, code, card, who=None, heard="yes save"):
        return client.post(f"{self.base}/agent/live/yes", headers=who or self.h, json={"code": code, "heard": heard, "draft": back(card)})

    def names(self):
        return {i["name"]: i for i in self.req("GET", "/catalog-items")}


def back(card):
    """What the web form sends (ItemCard.itemDraftOf)."""
    return {
        "supplier_id": card["supplier"]["id"], "supplier": card["supplier"]["name"], "broker_id": card["broker"]["id"], "broker": card["broker"]["name"], "request_id": card["request_id"],
        "lines": [{**{k: v for k, v in x.items() if k not in ("type", "same", "note")}, "type_id": x["type"]["id"], "type": x["type"]["name"]} for x in card["lines"]],
    }


@pytest.fixture(scope="module")
def s():
    return S()


def test_it_asks_only_for_what_is_missing_then_reads_back_and_saves_once(s):
    a = s.form({"lines": [{"name": "Jaya rice"}]})
    assert "code" not in a and {i["field"] for i in a["card"]["issues"]} == {"unit"}  # the subcategory comes from items like it
    assert a["card"]["lines"][0]["type"]["name"] == "Boiled Rice" and a["card"]["lines"][0]["type"]["suggested"]
    b = s.form({"lines": [{"line": 1, "unit": "bag"}]}, back(a["card"]))
    assert "how many kg in one bag" in b["tell"]["ask"]["en"]
    c = s.form({"lines": [{"line": 1, "size": 50, "buy": 40, "sell": 44, "basis": "per_kg", "reorder": 10}], "supplier": "Sup"}, back(b["card"]))
    assert "read_back" in c["tell"], c["tell"]
    say = c["tell"]["read_back"]["en"]
    assert say == "New item: JAYA RICE 50KG, 50 kg bag, purchase rate ₹40 per kg, selling rate ₹44 per kg. Under Boiled Rice. Supplier Sup. Shall I save it?"
    r = s.yes(c["code"], c["card"])
    assert r.status_code == 200, r.text
    item = s.names()["JAYA RICE 50KG"]
    full = s.req("GET", f"/catalog-items/{item['id']}")
    assert float(full["default_landing_cost"]) == 2000 and float(full["default_selling_cost"]) == 2200 and float(full["default_kg_per_bag"]) == 50
    assert s.yes(c["code"], c["card"]).status_code == 409  # one yes, one save
    u = client.post(f"{s.base}/agent/live/undo", headers=s.h, json={"code": r.json()["undo_code"]})
    assert u.status_code == 200 and "JAYA RICE 50KG" not in s.names()


def test_a_group_is_saved_together_or_not_at_all(s):
    g = s.form({"lines": [{"name": "Matta rice", "unit": "bag", "size": k} for k in (5, 10, 25, 50)], "subcategory": "boiled rice"})
    assert [x["name"] for x in g["card"]["lines"]] == ["MATTA RICE 5KG", "MATTA RICE 10KG", "MATTA RICE 25KG", "MATTA RICE 50KG"]
    one = s.form({"lines": [{"line": 3, "buy": 900}]}, back(g["card"]))
    assert [x["buy"] for x in one["card"]["lines"]] == [None, None, 900, None]
    s.post("/catalog-items", {"category_id": s.cat, "type_id": s.sub, "name": "MATTA RICE 25KG", "default_unit": "bag", "default_kg_per_bag": 25})  # somebody else was faster
    assert s.yes(one["code"], one["card"]).status_code == 409
    assert "MATTA RICE 5KG" not in s.names()
    less = s.form({"lines": [{"line": 3, "remove": True}]}, back(one["card"]))
    done = client.post(f"{s.base}/agent/item-card/save", headers=s.h, json={"draft": back(less["card"])})
    assert done.status_code == 200 and len(done.json()["items"]) == 3
    assert {"MATTA RICE 5KG", "MATTA RICE 10KG", "MATTA RICE 50KG"} <= set(s.names())


def test_nothing_is_kept_when_the_last_one_fails(s, monkeypatch):
    from app.routers import catalog

    real, n = catalog._insert_catalog_item, []

    async def third_fails(*a, **k):
        n.append(1)
        if len(n) == 3:
            raise catalog.HTTPException(400, "broken")
        return await real(*a, **k)

    monkeypatch.setattr(catalog, "_insert_catalog_item", third_fails)
    g = s.form({"lines": [{"name": x, "unit": "kg"} for x in ("Loose A one", "Loose B two", "Loose C three")], "subcategory": "raw rice"})
    r = client.post(f"{s.base}/agent/item-card/save", headers=s.h, json={"draft": back(g["card"])})
    assert r.status_code == 409 and "Nothing was saved" in r.text
    assert not [x for x in s.names() if x.startswith("LOOSE")]


def test_a_name_like_one_that_is_there_is_asked_about(s):
    a = s.form({"lines": [{"name": "Kollam rice", "unit": "bag", "size": 25}]})
    assert a["tell"]["already_there"] == ["KOLAM RICE 25KG"] and "code" not in a
    b = s.form({"lines": [{"line": 1, "is_new": True}]}, back(a["card"]))
    assert "read_back" in b["tell"]
    other_size = s.form({"lines": [{"name": "Kolam rice", "unit": "bag", "size": 10}]})
    assert "read_back" in other_size["tell"]  # another size of it is a new item
    same = s.form({"lines": [{"name": "kolam rice", "unit": "bag", "size": 25, "is_new": True}]})
    assert "already in the list" in same["card"]["issues"][0]["message"]  # the very same name can never be added twice


def test_size_words_for_box_and_tin(s):
    a = s.form({"lines": [{"name": "Good Day biscuit", "unit": "box"}, {"name": "Palm oil", "unit": "tin"}], "subcategory": "raw rice"})
    assert "how many pieces in one box" in a["tell"]["ask"]["en"] and "code" not in a and a["card"]["ready"]
    b = s.form({"lines": [{"line": 1, "size": 24}, {"line": 2, "size": 15, "size_unit": "litre"}]}, back(a["card"]))
    assert "GOOD DAY BISCUIT, box of 24 pieces; PALM OIL 15LTR, 15 litre tin" in b["tell"]["read_back"]["en"]
    c = s.form({"lines": [{"line": 1, "no_size": True}, {"line": 2, "size": 15}]}, back(a["card"]))
    assert "read_back" in c["tell"]


def test_the_usual_supplier_is_offered_not_linked_and_unknown_names_are_not_made(s):
    s.post("/trade-purchases", {"supplier_id": s.sup, "purchase_date": "2026-01-05", "status": "confirmed", "lines": [{"catalog_item_id": s.old, "item_name": "KOLAM RICE 25KG", "qty": "2", "unit": "bag", "kg_per_unit": "25", "landing_cost_per_kg": "40", "purchase_rate": "1000", "landing_cost": "1000"}]})
    a = s.form({"lines": [{"name": "Kolam rice", "unit": "bag", "size": 30}]})
    assert a["card"]["offer"]["supplier"]["name"] == "Sup" and a["card"]["supplier"]["id"] is None
    assert "Sup" in a["tell"]["offer_once"]["supplier"]
    n = len(s.req("GET", "/suppliers"))
    b = s.form({"supplier": "Nobody Traders"}, back(a["card"]))
    assert "No supplier is called Nobody Traders" in str(b["card"]["issues"]) and len(s.req("GET", "/suppliers")) == n
    assert "read_back" in s.form({"no_supplier": True}, back(b["card"]))["tell"]


def test_staff_can_add_items_but_never_rates(s):
    a = s.form({"lines": [{"name": "Staff rice", "unit": "bag", "size": 20, "buy": 1000, "sell": 1200}]}, who=s.staff)
    assert "buy" not in a["card"]["lines"][0] and "₹" not in str(a) and "rate" not in str(a["tell"])
    r = s.yes(a["code"], a["card"], who=s.staff)
    assert r.status_code == 200, r.text
    full = s.req("GET", f"/catalog-items/{s.names()['STAFF RICE 20KG']['id']}")
    assert not full.get("default_landing_cost")
    work = client.post(f"{s.base}/agent/tools/report/call", headers=s.staff, json={"args": {"topic": "staff"}}).json()["result"]
    assert "1 new item" in work["say"]["en"]


def test_undo_only_while_unused(s):
    a = s.form({"lines": [{"name": "Used rice", "unit": "bag", "size": 25}]})
    r = s.yes(a["code"], a["card"]).json()
    s.post(f"/stock/{r['items'][0]['id']}/physical-count", {"counted_qty": 3})
    u = client.post(f"{s.base}/agent/live/undo", headers=s.h, json={"code": r["undo_code"]})
    assert u.status_code == 409 and "USED RICE 25KG" in s.names()


def test_selling_below_buying_needs_a_tap(s):
    a = s.form({"lines": [{"name": "Cheap rice", "unit": "bag", "size": 25, "buy": 1000, "sell": 900}]})
    assert "needs_tap" in a["tell"] and "code" not in a and a["card"]["ready"]


def test_a_changed_form_is_not_saved_by_an_old_yes(s):
    a = s.form({"lines": [{"name": "Changed rice", "unit": "bag", "size": 25}]})
    d = {**a["card"], "lines": [{**a["card"]["lines"][0], "size": 50}]}
    assert s.yes(a["code"], d).status_code == 409
