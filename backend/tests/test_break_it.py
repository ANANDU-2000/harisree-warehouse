"""Try to break the server: every address, every role, with wrong, empty, huge and strange data. A wrong request gets a clear "no", never a server fault,
staff never receive a price, and nobody reaches another shop."""
import asyncio
import copy
import re
import uuid

import pytest
from fastapi.testclient import TestClient

from app.database import async_session_factory
from app.main import app
from app.models import Business
from tests.test_agent_records import S
from tests.test_staff_financial_redaction import _staff_headers
from tests.test_stock_in_hand import client

calm = TestClient(app, raise_server_exceptions=False)
SPEC = app.openapi()
NASTY = [None, "", "   ", 0, -1, 1e308, 10**30, 0.0001, "NaN", "Infinity", True, [], {}, "x" * 5000, "അരി 🍚", "<script>alert(1)</script>", "'; DROP TABLE users;--", "\x00", "2026-02-31", "0001-01-01", "9999-12-31", str(uuid.UUID(int=0))]
SHORT = [None, "", -1, 10**30, "NaN", [], "x" * 5000, "\x00", "2026-02-31"]  # for the fields inside a line of a list
#: signs people out, sends mail, takes minutes, never ends (the live stream), or removes the shop the test stands on
SKIP = re.compile(r"/auth/|/oauth/|/mcp|wipe|/backup|/exports?/|reset|ai-setup/test|/bootstrap|realtime")


def deref(sc):
    while "$ref" in sc:
        sc = SPEC["components"]["schemas"][sc["$ref"].rsplit("/", 1)[1]]
    for k in ("anyOf", "allOf", "oneOf"):
        if k in sc:
            return deref(next((x for x in sc[k] if x.get("type") != "null"), sc[k][0]))
    return sc


def good(sc, ids, name="", depth=0):
    """A body that looks right, so that the wrong value reaches the code behind the first check."""
    sc = deref(sc)
    if "enum" in sc:
        return sc["enum"][0]
    t = sc.get("type")
    if t == "object" or "properties" in sc:
        if depth > 4:
            return {}
        return {k: good(v, ids, k, depth + 1) for k, v in sc.get("properties", {}).items() if k in sc.get("required", []) or depth < 2}
    if t == "array":
        return [good(sc.get("items", {}), ids, name, depth + 1)]
    if t in ("integer", "number"):
        return 2
    if t == "boolean":
        return False
    f = sc.get("format")
    if f == "uuid" or name.endswith("_id"):
        return ids.get(name, str(uuid.uuid4()))
    if f == "date":
        return "2026-12-01"
    if f == "date-time":
        return "2026-12-01T10:00:00Z"
    pattern = sc.get("pattern", "")
    m = re.match(r"\^\(?([a-z_A-Z]+)", pattern)
    return m.group(1) if m else "test"


@pytest.fixture(scope="module")
def shop():
    s = S()
    bill = s.buy(qty=3)
    items = s.req("GET", "/catalog-items")
    item = (items if isinstance(items, list) else items["items"])[0]
    sup = s.req("GET", "/suppliers")
    s.ids = {"business_id": s.bid, "item_id": item["id"], "catalog_item_id": item["id"], "supplier_id": sup[0]["id"], "category_id": item.get("category_id") or str(uuid.uuid4())}
    s.ids["purchase_id"] = bill["id"] if isinstance(bill, dict) and "id" in bill else s.req("GET", "/trade-purchases")[0]["id"]
    s.who = {"owner": s.h, **{r: _staff_headers(s.h, s.bid, r) for r in ("admin", "manager", "staff")}}
    return s


def ops(*methods):
    for path, item in SPEC["paths"].items():
        for m, op in item.items():
            if m in methods and not SKIP.search(path):
                yield path, m, op


def fill(path, ids):
    return re.sub(r"\{(\w+)\}", lambda m: str(ids.get(m[1], uuid.uuid4())), path)


def test_every_question_with_strange_words_gets_an_answer(shop):
    """Every GET, for every role, plain and then with each word of the address set to something strange."""
    bad = []
    for path, _m, op in ops("get"):
        url = fill(path, shop.ids)
        params = [p for p in op.get("parameters", []) if p["in"] == "query"]
        need = {p["name"]: good(p["schema"], shop.ids, p["name"]) for p in params if p.get("required")}
        for role, h in shop.who.items():
            r = calm.get(url, headers=h, params=need)
            if r.status_code >= 500:
                bad.append(f"{role} GET {path} -> {r.status_code}")
        for p in params:
            for v in ("", "-1", "99999999999999999999", "x" * 3000, "2026-02-31", "0001-01-01", "9999-12-31", "%'\"\\_", "അരി", "\x00"):
                r = calm.get(url, headers=shop.h, params={**need, p["name"]: v})
                if r.status_code >= 500:
                    bad.append(f"GET {path}?{p['name']}={v[:20]!r} -> {r.status_code}")
        r = calm.get(re.sub(r"\{(\w+)\}", lambda m: shop.bid if m[1] == "business_id" else "not-an-id", path), headers=shop.h, params=need)
        if r.status_code >= 500:
            bad.append(f"GET {path} with a wrong id -> {r.status_code}")
    assert not bad, "\n" + "\n".join(sorted(set(bad)))


def test_every_form_with_wrong_values_is_refused_politely(shop):
    bad, tried = [], 0
    for path, m, op in ops("post", "put", "patch"):
        content = op.get("requestBody", {}).get("content", {})
        if "application/json" not in content:
            continue
        url, body = fill(path, shop.ids), good(content["application/json"]["schema"], shop.ids)
        tries = [("all", {}), ("all", []), ("all", None), ("all", "text")]
        if isinstance(body, dict):
            for k in body:
                tries += [(k, {**copy.deepcopy(body), k: v}) for v in NASTY]
                if isinstance(body[k], list) and body[k] and isinstance(body[k][0], dict):
                    tries += [(f"{k}.{i}", {**copy.deepcopy(body), k: [{**body[k][0], i: v}]}) for i in body[k][0] for v in SHORT]
        for name, b in tries:
            tried += 1
            try:
                r = calm.request(m, url, headers=shop.h, json=b)
            except ValueError:  # a number JSON itself cannot carry
                continue
            if r.status_code >= 500 and r.status_code != 503:
                v = b if not isinstance(b, dict) or name == "all" else b[name.split(".")[0]]
                bad.append(f"{m.upper()} {path} {name}={str(v)[:50]!r} -> {r.status_code}")
    assert tried > 1000
    assert not bad, f"\n{len(bad)} of {tried}\n" + "\n".join(sorted(set(bad)))


MONEY = re.compile(r"(rate|price|amount|cost|profit|margin|paid|freight|commission|_value|spend|landing)", re.I)


def money_in(x, at=""):
    if isinstance(x, dict):
        for k, v in x.items():
            if isinstance(v, (int, float)) and not isinstance(v, bool) and v and MONEY.search(k):
                yield f"{at}.{k}={v}"
            elif isinstance(v, str) and MONEY.search(k) and re.fullmatch(r"\d+(\.\d+)?", v) and float(v):
                yield f"{at}.{k}={v}"
            yield from money_in(v, f"{at}.{k}")
    elif isinstance(x, list):
        for v in x[:5]:
            yield from money_in(v, at + "[]")


# The New purchase form works with these; the owner can take "enter purchases" away from a staff member.
FORM_TERMS = re.compile(r"/(brokers|suppliers)(/\{\w+\})?: (\[\])?\.(commission_value|default_(discount|billty_rate|delivered_rate))=")


def test_staff_never_receive_a_price(shop):
    """Every address staff can read, in a shop where every money field has a value: an empty field once hid seven of them."""
    b, h, ids = shop.base, shop.h, dict(shop.ids)
    terms = {"default_discount": 3, "default_delivered_rate": 41, "default_billty_rate": 17}
    ids["broker_id"] = client.post(f"{b}/brokers", headers=h, json={"name": f"Money {uuid.uuid4().hex[:6]}", "commission_value": 7, **terms}).json()["id"]
    assert client.patch(f"{b}/suppliers/{ids['supplier_id']}", headers=h, json=terms).status_code == 200
    assert client.post(f"{b}/stock/staff-purchases", headers=h, json={"item_id": ids["item_id"], "qty": 1, "amount": 543}).status_code in (200, 201)
    line = {"catalog_item_id": ids["item_id"], "item_name": "Rice Bag", "qty": "2", "unit": "piece", "purchase_rate": "100", "landing_cost": "100", "freight_value": "9"}
    r = client.post(f"{b}/trade-purchases", headers=h, json={"supplier_id": ids["supplier_id"], "purchase_date": "2026-12-01", "status": "confirmed", "freight_value": "55", "freight_type": "separate", "commission_percent": "2", "lines": [line]})
    assert r.status_code == 201, r.text
    ids["purchase_id"] = r.json()["id"]
    people = lambda: {u["id"] for u in client.get(f"{b}/users", headers=h).json()}  # noqa: E731
    before = people()
    no_buy = _staff_headers(h, shop.bid)
    r = client.patch(f"{b}/users/{(people() - before).pop()}/permissions", headers=h, json={"permissions": {"purchase_create": False}})
    assert r.status_code == 200, r.text
    for who, may_buy in ((shop.who["staff"], True), (no_buy, False)):
        leaks = set()
        for path, _m, op in ops("get"):
            need = {p["name"]: good(p["schema"], ids, p["name"]) for p in op.get("parameters", []) if p["in"] == "query" and p.get("required")}
            r = calm.get(fill(path, ids), headers=who, params=need)
            if r.status_code == 200 and "json" in r.headers.get("content-type", ""):
                leaks |= {x for x in (f"{path}: {x}" for x in money_in(r.json())) if not (may_buy and FORM_TERMS.search(x))}
        assert not leaks, f"may buy: {may_buy}\n" + "\n".join(sorted(leaks))


def test_the_public_label_lookup_finds_one_item_and_gives_no_price(shop):
    code = f"L{uuid.uuid4().hex[:8]}"
    r = client.patch(f"{shop.base}/catalog-items/{shop.ids['item_id']}/barcode", headers=shop.h, json={"barcode": code})
    assert r.status_code == 200, r.text
    r = calm.get("/public/items/lookup", params={"barcode": code, "business": shop.bid})
    assert r.status_code == 200, r.text
    assert r.json()["name"] and not list(money_in(r.json()))
    twins = f"Twin {code}"

    async def two_shops_with_one_name():
        async with async_session_factory() as db:
            db.add_all([Business(name=twins), Business(name=twins)])
            await db.commit()

    asyncio.run(two_shops_with_one_name())
    for business in (twins, "no such shop", str(uuid.uuid4())):
        assert calm.get("/public/items/lookup", params={"barcode": code, "business": business}).status_code == 404


def test_nobody_reaches_another_shop(shop):
    other = S()
    bad = []
    for path, m, op in ops("get", "post", "put", "patch", "delete"):
        if "{business_id}" not in path or not op.get("security"):
            continue
        r = calm.request(m, fill(path, shop.ids), headers=other.h, **({} if m in ("get", "delete") else {"json": {}}))
        if r.status_code not in (401, 403, 404, 422):
            bad.append(f"{m.upper()} {path} -> {r.status_code}")
    assert not bad, "\n" + "\n".join(bad)


def test_a_wrong_or_missing_key_opens_nothing(shop):
    for h in ({}, {"Authorization": "Bearer x"}, {"Authorization": "Bearer "}, {"Authorization": "Basic abc"}, {"Authorization": shop.h["Authorization"][:-3] + "abc"}):
        bad = [f"{m} {p}" for p, m, op in ops("get", "post", "delete") if op.get("security") and calm.request(m, fill(p, shop.ids), headers=h).status_code not in (401, 403)]
        assert not bad, (h, bad[:10])


def test_the_shop_still_stands(shop):
    """After all of that the numbers are readable and the owner can still work."""
    assert client.get(f"{shop.base}/stock/list", headers=shop.h).status_code == 200
    assert client.get(f"{shop.base}/trade-purchases", headers=shop.h).status_code == 200
