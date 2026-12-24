"""Names as people say them, in English, in Malayalam and spelled wrongly. A guess is offered, never taken."""
import uuid

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import live_voice as L
from app.services.name_match import find
from tests.test_item_checks import _setup

client = TestClient(app)
ITEMS = [(uuid.uuid4(), n) for n in (
    "SUGAR 50 KG", "Sugar 2 Kg", "SUGAR SACHET", "BELLAM UNDA 30 KG", "BELLAM 30 KG AKS", "BELLAM LOOSE", "UZHUNNU ELITE 30 KG", "UZHUNNU ELITE 50 KG", "THUVARA HERO 50 KG", "THUVARA DOLPHIN 50KG",
    "THUVARA KING 30KG", "CHERUPAYAR RUBY 30 KG", "CHERUPARIPPU BULLET 30 KG", "CHERUPARIPPU LOOSE", "KADALAPARIPPU WB GOLD 30 KG", "KADALA WHITE APPLE 30 KG", "MALLI EAGLE 40 KG", "MANJAL BIT 50 KG", "MANJAL SF 50 KG",
    "JEERAKAM TIGER 30 KG", "KAPPALANDI MR GOLD 50KG", "RICE KURINJI GOLD 50KG", "RICE KURINJI GOLD 26 KG", "RICE JAYALALITHA 50 KG", "PACHARI KISSAN JAYA 50 KG", "BATRI JOKER 50 KG", "RED MASOOR CHAKRA 50KG", "BIRI RICE ROSEKAIMA 50 KG",
)]
PEOPLE = [(uuid.uuid4(), n) for n in ("KALPAKA TRADERS", "SREE KRISHNA AGENCIES", "A.S. TRADERS", "ASOKA TRADERS", "RAVI KUMAR", "SURESH BABU", "SURYA FOODS")]


def _hit(said, rows):
    f = find(said, rows)
    return f.exact or (f.full[0] if len(f.full) == 1 else None), [n for _, n in f.full or f.near]


@pytest.mark.parametrize("said,name", [
    ("sugar 50", "SUGAR 50 KG"), ("suger 50 kg", "SUGAR 50 KG"), ("പഞ്ചസാര 50", "SUGAR 50 KG"), ("panchasara 50 kilo bag", "SUGAR 50 KG"), ("ബെല്ലം ഉണ്ട", "BELLAM UNDA 30 KG"), ("vellam unda", "BELLAM UNDA 30 KG"),
    ("bellam A K S", "BELLAM 30 KG AKS"), ("urad elite 30", "UZHUNNU ELITE 30 KG"), ("tuvara hero", "THUVARA HERO 50 KG"), ("തുവര ഡോൾഫിൻ", "THUVARA DOLPHIN 50KG"), ("തുവര കിംഗ്", "THUVARA KING 30KG"), ("ചെറുപയർ റൂബി", "CHERUPAYAR RUBY 30 KG"),
    ("chana dal gold", "KADALAPARIPPU WB GOLD 30 KG"), ("kadala parippu gold", "KADALAPARIPPU WB GOLD 30 KG"), ("മല്ലി ഈഗിൾ", "MALLI EAGLE 40 KG"), ("turmeric bit", "MANJAL BIT 50 KG"), ("groundnut mr gold", "KAPPALANDI MR GOLD 50KG"),
    ("ജയലളിത അരി", "RICE JAYALALITHA 50 KG"), ("പച്ചരി കിസാൻ ജയ", "PACHARI KISSAN JAYA 50 KG"), ("biryani rice rosekaima", "BIRI RICE ROSEKAIMA 50 KG"),
])
def test_the_item_is_found(said, name):
    assert _hit(said, ITEMS)[0][1] == name


@pytest.mark.parametrize("said,inside", [
    ("sugar", {"SUGAR 50 KG", "Sugar 2 Kg", "SUGAR SACHET"}), ("jaggery", {"BELLAM LOOSE", "BELLAM 30 KG AKS", "BELLAM UNDA 30 KG"}), ("കുറിഞ്ഞി ഗോൾഡ്", {"RICE KURINJI GOLD 50KG", "RICE KURINJI GOLD 26 KG"}), ("sugar 25 kg", None), ("thuvara lion", None), ("cement", set()),
])
def test_when_it_could_be_several_or_none_nothing_is_picked(said, inside):
    hit, names = _hit(said, ITEMS)
    assert hit is None
    if inside is not None:
        assert set(names) == inside


@pytest.mark.parametrize("said,name", [("kalpaka", "KALPAKA TRADERS"), ("shri krishna", "SREE KRISHNA AGENCIES"), ("A S traders", "A.S. TRADERS"), ("രവി", "RAVI KUMAR"), ("സുരേഷ്", "SURESH BABU")])
def test_people(said, name):
    assert _hit(said, PEOPLE)[0][1] == name


def test_the_voice_gets_every_name_and_no_size_twice():
    assert L.short_list(["RICE CYCLE 50 KG", "SUGAR 50 KG", "RICE CYCLE 26 KG", "TRUSALT"]) == "RICE CYCLE 50 KG, 26 KG; SUGAR 50 KG; TRUSALT"
    assert L.MAX_NAMES >= 600


def _new_item(h, bid, sid, cat, name):
    return client.post(f"/v1/businesses/{bid}/catalog-items", headers=h, json={"category_id": cat, "name": name, "default_unit": "piece", "default_supplier_ids": [sid]}).json()["id"]


def test_a_word_is_learned_after_two_corrections_for_items_and_people():
    h, bid, sup, sid, cat = _setup()
    a = uuid.uuid4().hex[:5].upper()
    _new_item(h, bid, sid, cat, f"ZINGLE{a}")
    url = f"/v1/businesses/{bid}/agent"
    draft = lambda c: {"supplier_id": c["supplier"]["id"], "supplier": c["supplier"]["name"], "purchase_date": c["purchase_date"], "heard": c["heard"], "request_id": uuid.uuid4().hex, "lines": [{"catalog_item_id": x["item"]["id"], "item": x["item"]["name"], "qty": x["qty"], "unit": x["unit"], "rate": x["rate"], "heard": x["heard"], "no_selling_rate": True} for x in c["lines"]]}  # noqa: E731
    for n in range(2):
        c = client.post(f"{url}/purchase-card", headers=h, json={"supplier": "Wholesaleman", "lines": [{"item": "blue powder", "qty": n + 3, "unit": "piece", "rate": 10}]}).json()
        assert c["heard"]["supplier"] == "Wholesaleman" and c["lines"][0]["heard"] == "blue powder" and c["lines"][0]["item"]["id"] is None
        d = draft(c) | {"supplier_id": sid}
        d["lines"][0]["catalog_item_id"] = next(i["id"] for i in client.get(f"/v1/businesses/{bid}/catalog-items", headers=h).json() if i["name"] == f"ZINGLE{a}")
        r = client.post(f"{url}/purchase-card/save", headers=h, json=d)
        assert r.status_code == 200, r.text
    c = client.post(f"{url}/purchase-card", headers=h, json={"supplier": "wholesaleman", "lines": [{"item": "Blue powder", "qty": 9, "unit": "piece", "rate": 10}]}).json()
    assert c["supplier"]["id"] == sid and c["lines"][0]["item"]["name"] == f"ZINGLE{a}" and c["ready"]
    words = client.get(f"/v1/businesses/{bid}/learning", headers=h).json()["words"]
    w = next(x for x in words if x["word"] == "wholesaleman")
    assert w["on"] and w["item"] == sup
    assert client.delete(f"/v1/businesses/{bid}/learning/words/{w['id']}", headers=h).status_code == 204
    assert client.post(f"{url}/purchase-card", headers=h, json={"supplier": "wholesaleman", "lines": []}).json()["supplier"]["id"] is None
