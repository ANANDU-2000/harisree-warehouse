"""Items named like a bag but kept in kg, and prices that must never be invented from them."""
import uuid

from fastapi.testclient import TestClient

from app.main import app
from tests.test_staff_financial_redaction import _owner_and_business, _staff_headers
from tests.test_trade_purchases import _catalog_item_id, _supplier_id

client = TestClient(app)


def _setup():
    h, bid = _owner_and_business()
    sid, iid = _supplier_id(h, bid), _catalog_item_id(h, bid)
    cat = client.get(f"/v1/businesses/{bid}/catalog-items/{iid}", headers=h).json()["category_id"]
    sup = next(s["name"] for s in client.get(f"/v1/businesses/{bid}/suppliers", headers=h).json() if s["id"] == sid)
    return h, bid, sup, sid, cat


def _kg_item(h, bid, sid, cat, name, price):
    r = client.post(f"/v1/businesses/{bid}/catalog-items", headers=h, json={"category_id": cat, "name": name, "default_unit": "kg", "default_landing_cost": price, "default_supplier_ids": [sid]})
    assert r.status_code == 201, r.text
    iid = r.json()["id"]
    r = client.patch(f"/v1/businesses/{bid}/catalog-items/{iid}", headers=h, json={"default_unit": "kg", "default_landing_cost": price})
    assert r.status_code == 200, r.text
    return iid


def _buy(h, bid, sup, item, **line):
    return client.post(f"/v1/businesses/{bid}/agent/live/purchase", headers=h, json={"draft": {}, "said": {"supplier": sup, "no_extras": True, "lines": [{"item": item, "qty": 100, "unit": "bag", **line}]}}).json()


def test_a_saved_price_that_may_be_for_a_bag_is_never_multiplied_or_called_last():
    h, bid, sup, sid, cat = _setup()
    name = f"SUGAR{uuid.uuid4().hex[:5].upper()} 50 KG"
    _kg_item(h, bid, sid, cat, name, 1857.5)
    out = _buy(h, bid, sup, name)
    hint = out["card"]["lines"][0]["hint"]
    assert hint["rate"] is None and hint["rate_from"] is None and hint["saved_doubt"] == 1857.5
    assert "92,875" not in str(out) and "92875" not in str(out)
    assert "Last time" not in str(out["tell"])


def test_bags_of_an_item_kept_in_kg_say_why_and_offer_the_same_in_kg():
    h, bid, sup, sid, cat = _setup()
    name = f"BELLAM{uuid.uuid4().hex[:5].upper()} 30 KG"
    _kg_item(h, bid, sid, cat, name, 52.67)
    out = _buy(h, bid, sup, name, rate=1580, rate_basis="per_bag")
    ln = out["card"]["lines"][0]
    assert ln["unit_help"] == {"kg_per_bag": 30, "kg": 3000, "can_fix": True}
    assert "keeps" in ln["issues"][0]["message"] and "3,000 kg" in out["tell"]["kept_in_kg"]["en"]


def test_the_list_shows_the_new_price_and_fix_makes_bags_of_them():
    h, bid, sup, sid, cat = _setup()
    tag = uuid.uuid4().hex[:5].upper()
    sugar, bellam, loose, small = (_kg_item(h, bid, sid, cat, n, p) for n, p in ((f"SUGAR{tag} 50 KG", 1857.5), (f"BELLAM{tag} 30 KG", 52.67), (f"RICE{tag} 50 KG LOOSE", 40), (f"ATTA{tag} 5 KG", 40)))
    url = f"/v1/businesses/{bid}/learning/units"
    got = {x["id"]: x for x in client.get(url, headers=h).json()["items"]}
    assert loose not in got and small not in got
    assert (got[sugar]["price_is"], got[sugar]["bag_price"]["bag"]) == ("bag", 1857.5)
    assert (got[bellam]["price_is"], got[bellam]["bag_price"]["kg"]) == ("kg", 1580.1)
    r = client.post(url + "/fix", headers=h, json={"items": [{"id": sugar}, {"id": bellam}, {"id": loose}]}).json()
    assert len(r["fixed"]) == 2 and r["left"] == 1
    it = client.get(f"/v1/businesses/{bid}/catalog-items/{sugar}", headers=h).json()
    assert (it["default_unit"], it["default_kg_per_bag"], it["default_landing_cost"]) == ("bag", 50, 1857.5)
    out = _buy(h, bid, sup, f"BELLAM{tag} 30 KG", rate=1600, rate_basis="per_bag", no_selling_rate=True)
    ln = out["card"]["lines"][0]
    assert out["card"]["ready"] and out["card"]["total"] == 160000 and out["code"], out["tell"]
    assert (ln["hint"]["rate"], ln["hint"]["rate_from"]) == (1580.1, "saved")
    asked = _buy(h, bid, sup, f"BELLAM{tag} 30 KG")
    assert "Saved on the item, not from a bill: purchase rate ₹1,580.10 per bag" in asked["tell"]["lines"][0]["last_time"]["en"]
    assert _buy(h, bid, sup, f"BELLAM{tag} 30 KG", same_rate=True)["card"]["lines"][0]["rate"] is None  # "same as last time" needs a real bill
    odd = _buy(h, bid, sup, f"BELLAM{tag} 30 KG", rate=80000, rate_basis="per_bag", no_selling_rate=True)
    assert "code" not in odd and "saved price" in odd["tell"]["needs_tap"]
    assert sugar not in {x["id"] for x in client.get(url, headers=h).json()["items"]}


def test_items_in_use_are_left_out_of_fix_all_and_only_the_owner_may_fix():
    h, bid, _sup, sid, cat = _setup()
    tag = uuid.uuid4().hex[:5].upper()
    a, b = _kg_item(h, bid, sid, cat, f"DAL{tag} 30 KG", 90), _kg_item(h, bid, sid, cat, f"GRAM{tag} 30 KG", 80)
    client.patch(f"/v1/businesses/{bid}/catalog-items/{a}", headers=h, json={"reorder_level": 10})
    url = f"/v1/businesses/{bid}/learning/units"
    r = client.post(url + "/fix", headers=h, json={"items": [{"id": a}, {"id": b}]}).json()
    assert [x["id"] for x in r["fixed"]] == [b]
    assert [x["id"] for x in client.post(url + "/fix", headers=h, json={"items": [{"id": a}]}).json()["fixed"]] == [a]
    staff = _staff_headers(h, bid)
    assert client.get(url, headers=staff).status_code == 403
    assert client.post(url + "/fix", headers=staff, json={"items": [{"id": a}]}).status_code == 403


def test_kept_in_kg_is_said_before_a_price_is_asked_for():
    h, bid, sup, sid, cat = _setup()
    name = f"GREENPEAS{uuid.uuid4().hex[:5].upper()} 50 KG"
    _kg_item(h, bid, sid, cat, name, 60)
    out = _buy(h, bid, sup, name)
    issues = out["card"]["lines"][0]["issues"]
    assert [x["field"] for x in issues] == ["qty"] and "in kg, not in bags" in issues[0]["message"]
    loose = f"RICE{uuid.uuid4().hex[:5].upper()} 50 KG LOOSE"
    _kg_item(h, bid, sid, cat, loose, 40)
    assert _buy(h, bid, sup, loose)["card"]["lines"][0]["unit_help"]["can_fix"] is False  # loose is right in kg


def test_a_price_for_a_bag_is_never_read_as_a_price_for_a_kg():
    h, bid, sup, sid, cat = _setup()
    name = f"SUGAR{uuid.uuid4().hex[:5].upper()} 50 KG"
    iid = _kg_item(h, bid, sid, cat, name, 1857.5)
    url = f"/v1/businesses/{bid}/agent/live/purchase"
    # said again in kg, with the price of a bag: 5,000 kg at 38 a kg, not 95 lakh
    said = {"supplier": sup, "lines": [{"item": name, "qty": 5000, "unit": "kg", "rate": 1900, "rate_basis": "per_bag", "selling_rate": 2000, "selling_rate_basis": "per_bag"}]}
    c = client.post(url, headers=h, json={"draft": {}, "said": said}).json()["card"]
    assert (c["lines"][0]["rate"], c["lines"][0]["selling_rate"], c["total"]) == (38, 40, 190000)
    # bags on the form with their price, then "write it in kg"
    draft = {"supplier_id": sid, "supplier": sup, "lines": [{"catalog_item_id": iid, "item": name, "qty": 100, "unit": "bag", "rate": 1900, "rate_basis": "per_bag", "no_selling_rate": True}]}
    c = client.post(url, headers=h, json={"draft": draft, "said": {"lines": [{"line": 1, "qty": 5000, "unit": "kg"}]}}).json()["card"]
    assert (c["lines"][0]["rate"], c["total"]) == (38, 190000)
    # the voice repeats the number and wrongly calls it "per kg"
    c = client.post(url, headers=h, json={"draft": draft, "said": {"lines": [{"line": 1, "qty": 5000, "unit": "kg", "rate": 1900, "rate_basis": "per_kg"}]}}).json()["card"]
    assert (c["lines"][0]["rate"], c["total"]) == (38, 190000)
    # a new number said per kg is per kg
    c = client.post(url, headers=h, json={"draft": draft, "said": {"lines": [{"line": 1, "qty": 5000, "unit": "kg", "rate": 39, "rate_basis": "per_kg"}]}}).json()["card"]
    assert (c["lines"][0]["rate"], c["total"]) == (39, 195000)
    # no size known: it asks
    plain = f"KISMIS{uuid.uuid4().hex[:5].upper()}"
    _kg_item(h, bid, sid, cat, plain, 300)
    out = _buy(h, bid, sup, plain, unit="kg", rate=1900, rate_basis="per_bag")
    assert out["card"]["total"] is None and "for one kg" in out["card"]["lines"][0]["issues"][0]["message"]


def test_per_bag_or_per_kg_is_not_asked_when_the_known_price_tells():
    h, bid, sup, sid, cat = _setup()
    name = f"URAD{uuid.uuid4().hex[:5].upper()} 30 KG"
    iid = _kg_item(h, bid, sid, cat, name, 100)
    client.post(f"/v1/businesses/{bid}/learning/units/fix", headers=h, json={"items": [{"id": iid}]})
    for rate, key, total in ((3200, "per_bag", 320000), (105, "per_kg", 315000)):
        c = _buy(h, bid, sup, name, rate=rate, no_selling_rate=True)["card"]
        assert (c["lines"][0]["rate_basis_key"], c["total"]) == (key, total)
    assert _buy(h, bid, sup, name, rate=700, no_selling_rate=True)["card"]["total"] is None  # near neither: it asks


def test_a_missing_subcategory_is_asked_with_the_names_there_are():
    """By voice nobody looks at the list on the screen: "pick one" alone left the person guessing."""
    h, bid, sup, _, cat = _setup()
    for n in ("Nuts and seeds", "Dal and pulses"):
        assert client.post(f"/v1/businesses/{bid}/item-categories/{cat}/category-types", headers=h, json={"name": n}).status_code == 201
    say = lambda draft, **said: client.post(f"/v1/businesses/{bid}/agent/live/items", headers=h, json={"draft": draft, "said": said}).json()  # noqa: E731
    r = say({}, supplier=sup, no_broker=True, lines=[{"name": "PEANUT", "unit": "bag", "size": 50, "subcategory": "Biscuits"}])
    assert any(n.startswith("Nuts and seeds") for n in r["tell"]["subcategories_there_are"]) and "code" not in r
    r = say({}, supplier=sup, no_broker=True, subcategory="Nuts and seeds", lines=[{"name": "PEANUT", "unit": "bag", "size": 50}])
    assert "subcategories_there_are" not in r["tell"] and r["code"]


def test_the_size_is_put_into_a_name_once():
    """HP0L is no size of 0 litre, and the 1 litre of the bottles is not the 25 kg of the bag."""
    from app.services.agent_item_card import _full_name, weight_in

    for name, size, want in (("PHOTO HP0L", 25, "PHOTO HP0L 25KG"), ("OIL 1L 25KG", 25, "OIL 1L 25KG"), ("OIL 1L 25KG", 30, "OIL 1L 30KG"), ("SUGAR 50 kg", 25, "SUGAR 25 kg"), ("SUGAR", 50, "SUGAR 50KG")):
        once, _ = _full_name(name, "bag", size, "kg")
        assert once == want
        assert _full_name(once, "bag", size, "kg")[0] == want
    assert weight_in("OIL 1L 25KG") == 25 and weight_in("PHOTO HP0L") is None
