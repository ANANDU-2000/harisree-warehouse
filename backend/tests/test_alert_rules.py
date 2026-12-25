"""Alerts that come by themselves: when a phone rings, what waits, who is told, and "tell the owner"."""
import asyncio
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from app.database import async_session_factory
from app.main import app
from app.models import AppNotification as N, Membership
from app.services import alert_rules as R
from app.services import notification_emitter as E
from tests.test_scheduled_notification_jobs import _register_and_business
from tests.test_staff_financial_redaction import _staff_headers
from tests.test_trade_purchases import _catalog_item_id, _line_body, _supplier_id

client = TestClient(app)
NIGHT = R.night


def _db(fn):
    async def go():
        async with async_session_factory() as db:
            return await fn(db)

    return asyncio.run(go())


@pytest.fixture()
def rings(monkeypatch):
    got: list[tuple[str, str, str | None, str | None]] = []

    async def fake(db, *, business_id, user_ids, title, body, url):
        got.extend((str(u), title, body, url) for u in user_ids)
        return len(user_ids)

    monkeypatch.setattr(E, "send_push_to_users", fake)
    monkeypatch.setattr("app.services.push_sender.send_push_to_users", fake)
    return got


@pytest.fixture()
def shop():
    async def quiet(db):  # what other tests left waiting must not ring in here
        await db.execute(update(N).values(read_at=datetime.now(timezone.utc)))
        await db.commit()

    _db(quiet)
    h, bid, uid = _register_and_business()
    return h, bid, uid


def _emit(bid, uid, kind="count_mismatch", title="A", **kw):
    async def go(db):
        await E.emit_notification(db, business_id=uuid.UUID(bid), user_ids=[uuid.UUID(str(uid))], kind=kind, title=title, **kw)
        await db.commit()

    _db(go)


def _owner(bid):
    return _db(lambda db: db.scalar(select(Membership.user_id).where(Membership.business_id == uuid.UUID(bid), Membership.role == "owner")))


def _rows(bid, kind):
    async def go(db):
        return (await db.execute(select(N).where(N.business_id == uuid.UUID(bid), N.kind == kind).order_by(N.created_at))).scalars().all()

    return _db(go)


def _older(bid, minutes):
    async def go(db):
        await db.execute(update(N).where(N.business_id == uuid.UUID(bid)).values(created_at=datetime.now(timezone.utc) - timedelta(minutes=minutes)))
        await db.commit()

    _db(go)


def _flush():
    return _db(R.send_waiting)


@pytest.mark.parametrize("hour,quiet", [(6, True), (7, False), (12, False), (20, False), (21, True), (0, True)])
def test_the_night_is_the_shops_night(hour, quiet):
    assert NIGHT(datetime(2026, 12, 25, hour, 30, tzinfo=R.business_tz())) is quiet


def test_at_night_it_waits_and_comes_together_at_seven(shop, rings, monkeypatch):
    _h, bid, _ = shop
    me = _owner(bid)
    monkeypatch.setattr(R, "night", lambda now=None: True)
    for t in ("Backup", "Sugar", "Rice", "Salt"):
        _emit(bid, me, title=t)
    _emit(bid, me, kind="ai_waiting", title="ChatGPT prepared a purchase")
    assert [r[1] for r in rings] == ["ChatGPT prepared a purchase"]  # the person asked for it a moment ago
    _flush()
    assert len(rings) == 1
    monkeypatch.setattr(R, "night", lambda now=None: False)
    _flush()
    assert [r[1] for r in rings[1:]] == ["4 alerts"] and "And 1 more" in rings[1][2] and rings[1][3] == "/notifications"
    _flush()
    assert len(rings) == 2  # never twice


def test_what_was_read_at_night_does_not_ring_in_the_morning(shop, rings, monkeypatch):
    h, bid, _ = shop
    monkeypatch.setattr(R, "night", lambda now=None: True)
    _emit(bid, _owner(bid), title="Sugar")
    client.post(f"/v1/businesses/{bid}/notifications/mark-all-read", headers=h)
    monkeypatch.setattr(R, "night", lambda now=None: False)
    _flush()
    assert rings == []


def test_fifty_at_once_are_three_and_one(shop, rings):
    _h, bid, _ = shop
    me = _owner(bid)
    for i in range(50):
        _emit(bid, me, kind="low_stock", title=f"Out of stock: item {i}")
    assert len(rings) == 3
    _flush()
    assert len(rings) == 4 and rings[3][1] == "47 alerts"
    assert len(_rows(bid, "low_stock")) == 50


def test_one_item_rings_once_but_a_person_is_always_heard(shop, rings):
    h, bid, _ = shop
    me, item = _owner(bid), uuid.UUID(_catalog_item_id(h, bid))
    _emit(bid, me, title="40 bags missing", related_item_id=item)
    _emit(bid, me, kind="low_stock", title="Out of stock", related_item_id=item)
    _emit(bid, me, kind="staff_message", title="Anil: finished", related_item_id=item)
    assert [r[1] for r in rings] == ["40 bags missing", "Anil: finished"]


def test_a_kind_can_be_switched_off_and_stays_in_the_list(shop, rings):
    h, bid, _ = shop
    url = f"/v1/businesses/{bid}/notifications/choices"
    c = client.get(url, headers=h).json()
    assert all(k["on"] for k in c["kinds"]) and c["speak"] and c["can_speak"]
    c = client.put(url, headers=h, json={"off": ["counts", "nonsense"], "speak": True}).json()
    assert [k["key"] for k in c["kinds"] if not k["on"]] == ["counts"]
    _emit(bid, _owner(bid), title="Quiet")
    _emit(bid, _owner(bid), kind="app_problem", title="Loud")
    assert [r[1] for r in rings] == ["Loud"] and len(_rows(bid, "count_mismatch")) == 1
    st = client.get(url, headers=_staff_headers(h, bid)).json()
    assert {k["key"] for k in st["kinds"]} == {"stock", "goods"} and not st["can_speak"]


def test_every_kind_the_app_sends_belongs_to_one_switch():
    import re
    from pathlib import Path

    src = "\n".join(p.read_text(encoding="utf-8") for p in Path(R.__file__).parents[1].rglob("*.py"))
    kinds = [k for _l, ks, _s in R.GROUPS.values() for k in ks]
    assert len(kinds) == len(set(kinds))
    for k in kinds:
        assert re.search(rf"[\"']{k}[\"']", src.replace(Path(R.__file__).read_text(encoding="utf-8"), "")), k


def test_only_the_owner_is_spoken_to_and_only_by_day(shop, monkeypatch):
    h, bid, _ = shop
    st = _staff_headers(h, bid)
    iid = _catalog_item_id(h, bid)
    assert client.post(f"/v1/businesses/{bid}/stock/{iid}/physical-count", headers=h, json={"counted_qty": 5}).status_code < 300
    assert client.post(f"/v1/businesses/{bid}/stock/{iid}/physical-count", headers=st, json={"counted_qty": 0}).status_code < 300
    heard = lambda who: [x["say"]["en"] for x in client.get(f"/v1/businesses/{bid}/agent/alerts", headers=who).json()["notifications"] if x["say"]]  # noqa: E731
    assert any("finished" in x for x in heard(h)), heard(h)  # also without a reorder level
    assert heard(st) == []
    client.put(f"/v1/businesses/{bid}/notifications/choices", headers=h, json={"off": [], "speak": False})
    assert heard(h) == []
    client.put(f"/v1/businesses/{bid}/notifications/choices", headers=h, json={"off": [], "speak": True})
    monkeypatch.setattr(R, "night", lambda now=None: True)
    assert heard(h) == []


def _buy(h, bid, **kw):
    tag = uuid.uuid4().hex[:6]
    r = client.post(f"/v1/businesses/{bid}/trade-purchases", headers=h, json={"purchase_date": date.today().isoformat(), "supplier_id": _supplier_id(h, bid, name=f"Sup {tag}"), "lines": [_line_body(_catalog_item_id(h, bid))], **kw})
    assert r.status_code == 201, r.text
    return r.json()


def test_staff_hear_of_a_new_order_after_a_minute_without_prices(shop, rings):
    h, bid, _ = shop
    _staff_headers(h, bid)
    _buy(h, bid)
    _flush()
    assert rings == []
    _older(bid, 2)
    _flush()
    assert len(rings) == 1 and rings[0][1].startswith("New order") and "₹" not in rings[0][2] and "Rs" not in rings[0][2]


def test_an_order_undone_in_that_minute_is_never_told_and_a_later_one_is_called_off(shop, rings):
    h, bid, _ = shop
    _staff_headers(h, bid)
    a = _buy(h, bid)
    assert client.delete(f"/v1/businesses/{bid}/trade-purchases/{a['id']}", headers=h).status_code < 300
    _older(bid, 2)
    _flush()
    assert _rows(bid, "order_new") == [] and _rows(bid, "order_cancelled") == [] and not [r for r in rings if "order" in r[1].lower()]
    b = _buy(h, bid)
    _older(bid, 2)
    _flush()
    rings.clear()
    assert client.post(f"/v1/businesses/{bid}/trade-purchases/{b['id']}/cancel", headers=h, json={"reason": "x"}).status_code < 300
    assert [r[2] for r in rings if r[1].startswith("Order cancelled")] == ["Do not receive these goods."]


def test_the_morning_message_has_late_goods_and_money_for_the_owner_only(shop, rings):
    from app.services.scheduled_notification_jobs import run_daily_summary

    h, bid, _ = shop
    tag = uuid.uuid4().hex[:8]
    r = client.post(f"/v1/businesses/{bid}/users", headers=h, json={"full_name": "Boss", "email": f"m{tag}@example.com", "phone": f"9{uuid.uuid4().int % 10**9:09d}", "role": "manager", "password": f"Qa-{tag}-Pass1"})
    assert r.status_code in (200, 201), r.text
    _staff_headers(h, bid)
    old = (date.today() - timedelta(days=12)).isoformat()
    _buy(h, bid, purchase_date=old, payment_days=5)
    rings.clear()

    async def go(db):
        return await run_daily_summary(db, today=date.today())

    _db(go)
    here = {u["id"] for u in client.get(f"/v1/businesses/{bid}/users", headers=h).json()}  # other tests leave their own shops in the database
    bodies = {b for u, t, b, _r in rings if t.startswith("Good morning") and str(u) in here}
    assert len(bodies) == 2
    owner = next(b for b in bodies if "₹" in b)
    other = next(b for b in bodies if "₹" not in b)
    assert "1 order is late" in owner and "12 days ago" in owner and "1 payment is due" in owner and "7 days late" in owner
    assert "1 order is late" in other and "payment" not in other


# ---- tell the owner

def _tell(h, bid, **draft):
    return client.post(f"/v1/businesses/{bid}/agent/change-card/save", headers=h, json={"action": "tell_owner", "draft": draft})


def test_staff_tell_the_owner_and_the_owner_sees_who_and_the_apps_own_count(shop, rings):
    h, bid, _ = shop
    st, iid = _staff_headers(h, bid), _catalog_item_id(h, bid)
    client.post(f"/v1/businesses/{bid}/stock/{iid}/physical-count", headers=h, json={"counted_qty": 7})
    _older(bid, 10)
    rings.clear()
    name = client.get(f"/v1/businesses/{bid}/catalog-items/{iid}", headers=h).json()["name"]
    r = _tell(st, bid, message="It is finished", item=name, item_id=iid)
    assert r.status_code == 200, r.text
    n = _rows(bid, "staff_message")[-1]
    assert name in n.title and "It is finished" in n.title and "In the app: 7" in n.body and n.action_route.endswith(iid)
    assert len(rings) == 1 and rings[0][0] == str(_owner(bid))
    _tell(st, bid, message="it is finished", item=name, item_id=iid)
    assert len(rings) == 1  # the same words again are one message


def test_ten_a_day_and_the_eleventh_is_told_to_call(shop):
    h, bid, _ = shop
    st = _staff_headers(h, bid)
    assert [_tell(st, bid, message=f"note {i}").status_code for i in range(10)] == [200] * 10
    r = _tell(st, bid, message="one more")
    assert r.status_code == 409 and "call the owner" in r.text


@pytest.mark.parametrize("bad", [{}, {"message": "   "}, {"message": None}])
def test_an_empty_message_is_asked_for(shop, bad):
    h, bid, _ = shop
    r = _tell(_staff_headers(h, bid), bid, **bad)
    assert r.status_code == 422 and "What should I tell the owner" in r.text


def test_the_owner_has_nobody_to_tell_and_another_shop_is_never_reached(shop):
    h, bid, _ = shop
    assert _tell(h, bid, message="hello").status_code == 403
    _h2, other, _ = _register_and_business()
    assert _tell(_staff_headers(h, bid), other, message="hello").status_code in (403, 404)


def test_it_is_said_back_before_it_is_sent():
    from app.services import agent_records as C

    card = {"action": "tell_owner", "title": "Message to the owner", "ready": True, "warning": "", "issues": [], "open": None, "facts": [["Item", "SUGAR 50KG"], ["In the app", "7 bags"]], "fields": [], "values": {"message": "Only two torn bags are left"}}
    said = C.tell(card)["read_back"]
    assert said["en"] == "To the owner: SUGAR 50KG. Only two torn bags are left. Shall I send it?" and "അയക്കട്ടെ" in said["ml"]
