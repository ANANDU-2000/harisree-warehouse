"""New orders on WhatsApp, with a pretend Meta: who gets what, when, and what happens when something goes wrong."""
import asyncio
import base64
import hashlib
import hmac
import json
import re
import uuid
import zlib
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import select, update

from app.database import async_session_factory
from app.models.owner_ops import WhatsAppDeliveryLog as Log
from app.services import whatsapp_po_delivery as W
from tests.test_staff_financial_redaction import _staff_headers
from tests.test_stock_in_hand import Shop, client

KEY, PID, SECRET = "EAAtest_key_that_is_long_enough", "109876543210", "0123456789abcdef0123456789abcdef"


class Meta:
    """Answers like Meta. ``say`` = what the next calls to /messages answer."""

    def __init__(self):
        self.pdfs, self.sent, self.say = [], [], []

    def __call__(self, req: httpx.Request) -> httpx.Response:
        assert req.headers["authorization"] == f"Bearer {KEY}"
        if req.method == "GET":
            return httpx.Response(200, json={"verified_name": "Harisree", "display_phone_number": "+91 90000 00000"})
        if req.url.path.endswith("/media"):
            body = req.read()
            self.pdfs.append(body[body.index(b"%PDF"):])
            return httpx.Response(200, json={"id": "m1"})
        if self.say:
            what = self.say.pop(0)
            if isinstance(what, Exception):
                raise what
            if what is not None:
                return httpx.Response(what[0], json={"error": {"code": what[1], "message": "x"}})
        self.sent.append(json.loads(req.content))
        return httpx.Response(200, json={"messages": [{"id": f"wamid.{uuid.uuid4().hex}"}]})


def text_of(pdf: bytes) -> str:
    """The words our own PDF maker wrote."""
    out = []
    for raw in re.findall(rb"stream\r?\n(.*?)endstream", pdf, re.S):
        page = zlib.decompress(base64.a85decode(raw.strip().removesuffix(b"~>")))
        out += [x.decode("latin-1") for x in re.findall(rb"\((.*?)\) Tj", page)]
    assert out
    return " ".join(out)


def run(work):
    async def go():
        async with async_session_factory() as db:
            return await work(db)

    return asyncio.run(go())


class S(Shop):
    def __init__(self):
        super().__init__()
        self.staff = _staff_headers(self.h, self.bid)
        self.manager = _staff_headers(self.h, self.bid, "manager")
        self.admin = _staff_headers(self.h, self.bid, "admin")
        users = self.req("GET", "/whatsapp/people")
        self.man = next(u for u in users if u["role"] == "staff")

    def keys(self):
        return self.req("PUT", "/connections/whatsapp", {"key": KEY, "phone_id": PID, "secret": SECRET})

    def choose(self, uid=None, on=True):
        return self.req("PUT", f"/whatsapp/people/{uid or self.man['id']}", {"on": on, "agreed": True})

    def bill(self, qty=10, who=None):
        r = client.post(f"{self.base}/trade-purchases", headers=who or self.h, json={
            "supplier_id": self.sup, "purchase_date": datetime.now().date().isoformat(), "status": "confirmed", "force_duplicate": True,
            "lines": [{"catalog_item_id": self.iid, "item_name": "Rice Bag", "qty": str(qty), "unit": "piece", "purchase_rate": "123.45", "landing_cost": "123.45", "selling_rate": "150"}]})
        assert r.status_code == 201, r.text
        return r.json()

    def of(self, bill):
        return self.req("GET", f"/whatsapp/orders/{bill['id']}")

    def minute(self, late=True):
        async def go(db):
            if late:
                await db.execute(update(Log).where(Log.business_id == uuid.UUID(self.bid), Log.status == "waiting").values(send_after=datetime.now(timezone.utc) - timedelta(seconds=1)))
                await db.commit()
            return await W.send_due(db)

        return run(go)

    def hook(self, *statuses, secret=SECRET):
        raw = json.dumps({"entry": [{"changes": [{"value": {"statuses": list(statuses)}}]}]}).encode()
        return client.post(f"/v1/whatsapp/webhook/{self.bid}", content=raw, headers={"X-Hub-Signature-256": "sha256=" + hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()})

    def wamid(self, bill):
        return run(lambda db: db.scalar(select(Log.message_id).where(Log.po_id == uuid.UUID(bill["id"])).order_by(Log.created_at.desc()).limit(1)))


@pytest.fixture
def meta(monkeypatch):
    m = Meta()
    monkeypatch.setattr(W, "TRANSPORT", httpx.MockTransport(m))
    monkeypatch.setattr("asyncio.sleep", asyncio.sleep)
    return m


@pytest.fixture(scope="module")
def s():
    x = S()
    x.keys()
    x.choose()
    return x


@pytest.mark.parametrize("said, kept", [
    ("98765 43210", "919876543210"), ("+91 98765-43210", "919876543210"), ("098765 43210", "919876543210"), ("0091 9876543210", "919876543210"),
    ("+971 50 123 4567", "971501234567"), ("12345", None), ("", None), (None, None), ("1234567890", None), ("91 12345 67890", None),
])
def test_numbers(said, kept):
    assert W.number(said) == kept


def test_nothing_happens_before_it_is_set_up(meta):
    x = S()
    x.choose()
    b = x.bill()
    assert x.of(b) == {"on": False, "ready": False, "people": [], "tell": None} and x.minute() == 0 and not meta.sent


def test_the_staff_get_the_order_after_a_minute_without_prices(s, meta):
    b = s.bill(7)
    assert s.of(b)["people"][0]["status"] == "waiting" and s.minute(late=False) == 0 and not meta.sent
    assert s.minute() == 1 and s.minute() == 0 and len(meta.sent) == 1
    t = meta.sent[0]
    assert t["type"] == "template" and t["to"] == W.number(s.man["phone"]) and t["template"]["name"] == "harisree_order"
    assert [p["text"] for p in t["template"]["components"][1]["parameters"]] == [b["human_id"], "Sup", "new", "Rice Bag 7 piece"]
    pdf = text_of(meta.pdfs[0])
    assert "Rice Bag" in pdf and "7 piece" in pdf and b["human_id"] in pdf
    assert not any(w in pdf for w in ("123.45", "864", "150", "Rs", "Total", "Paid")), pdf
    assert s.of(b)["people"][0]["status"] == "sent"


@pytest.mark.parametrize("who, n", [("admin", 1), ("manager", 0)])
def test_only_orders_of_the_owner_and_admin_go_out(s, meta, who, n):
    b = s.bill(who=getattr(s, who))
    assert len(s.of(b)["people"]) == n
    s.minute()


def test_reports_of_meta_late_twice_and_false(s, meta):
    b = s.bill()
    s.minute()
    w = s.wamid(b)
    now = lambda: s.of(b)["people"][0]["status"]  # noqa: E731
    assert s.hook({"id": w, "status": "read"}, secret="f" * 32).status_code == 403 and now() == "sent"
    assert s.hook({"id": w, "status": "read"}).status_code == 200 and now() == "read"
    assert s.hook({"id": w, "status": "delivered"}, {"id": w, "status": "sent"}).status_code == 200 and now() == "read"  # late
    assert s.hook({"id": w, "status": "failed", "errors": [{"code": 131026}]}).status_code == 200 and now() == "read"
    assert client.post(f"/v1/whatsapp/webhook/{s.bid}", content=b"{}").status_code == 403


def test_a_number_that_is_not_on_whatsapp(s, meta):
    b = s.bill()
    s.minute()
    s.hook({"id": s.wamid(b), "status": "failed", "errors": [{"code": 131026}]})
    p = s.of(b)["people"][0]
    assert p["status"] == "failed" and "not on WhatsApp" in p["say"]
    notes = client.get(f"{s.base}/notifications", headers=s.h).text
    assert f"Order {b['human_id']} did not reach" in notes
    after = s.req("POST", f"/whatsapp/orders/{b['id']}/again/{p['id']}")
    assert after["people"][0]["status"] == "waiting" and s.minute() == 1
    assert client.post(f"{s.base}/whatsapp/orders/{b['id']}/again/{p['id']}", headers=s.h).status_code == 409


def test_an_undone_bill_is_never_sent(s, meta):
    gone, off = s.bill(), s.bill()
    s.req("DELETE", f"/trade-purchases/{gone['id']}")
    s.post(f"/trade-purchases/{off['id']}/cancel", {"reason": "wrong"})
    s.minute()
    assert not meta.sent and s.of(off)["people"][0]["status"] == "stopped"


def test_changed_or_cancelled_later_one_tap_tells_them(s, meta):
    b = s.bill()
    s.minute()
    assert s.of(b)["tell"] is None and client.post(f"{s.base}/whatsapp/orders/{b['id']}/tell", headers=s.h).status_code == 409
    s.post(f"/trade-purchases/{b['id']}/cancel", {"reason": "wrong"})
    assert s.of(b)["tell"] == "cancelled"
    s.req("POST", f"/whatsapp/orders/{b['id']}/tell")
    assert s.minute() == 1 and meta.sent[-1]["template"]["components"][1]["parameters"][2]["text"] == "cancelled"
    assert "Do not receive" in text_of(meta.pdfs[-1]) and s.of(b)["tell"] is None


def test_busy_is_tried_again_and_then_given_up(s, meta):
    b = s.bill()
    meta.say = [(500, 0), httpx.ConnectError("no net"), (400, 130429), (429, 0)]
    for want in ("waiting", "waiting", "waiting", "failed"):
        s.minute()
        assert s.of(b)["people"][0]["status"] == want
    assert not meta.sent


def test_no_answer_is_never_sent_twice(s, meta):
    b = s.bill()
    meta.say = [httpx.ReadTimeout("slow")]
    s.minute()
    s.minute()
    p = s.of(b)["people"][0]
    assert p["status"] == "failed" and "may have arrived" in p["say"] and not meta.sent


def test_a_restart_half_way_is_never_sent_twice(s, meta):
    b = s.bill()

    async def cut(db):
        await db.execute(update(Log).where(Log.po_id == uuid.UUID(b["id"])).values(status="sending", last_attempted_at=datetime.now(timezone.utc) - timedelta(minutes=6)))
        await db.commit()

    run(cut)
    s.minute()
    assert s.of(b)["people"][0]["status"] == "failed" and not meta.sent


def test_an_old_order_is_not_sent_after_a_day_without_server(s, meta):
    b = s.bill()

    async def age(db):
        await db.execute(update(Log).where(Log.po_id == uuid.UUID(b["id"])).values(created_at=datetime.now(timezone.utc) - timedelta(hours=30)))
        await db.commit()

    run(age)
    s.minute()
    assert "server was off" in s.of(b)["people"][0]["say"] and not meta.sent


def test_key_that_ended_tells_only_the_owner_once(s, meta):
    meta.say = [(401, 190), (401, 190)]
    a, b = s.bill(), s.bill()
    s.minute()
    assert "no longer valid" in s.of(a)["people"][0]["say"] and s.of(b)["people"][0]["status"] == "failed"
    count = lambda h: client.get(f"{s.base}/notifications", headers=h).text.count("WhatsApp orders are not going out")  # noqa: E731
    assert count(s.h) == 1 and count(s.manager) == 0


def test_two_people_with_one_number_get_one_message_and_leaving_stops_it(meta):
    x = S()
    x.keys()
    x.choose()
    boss = next(u for u in x.req("GET", "/whatsapp/people") if u["role"] == "manager")
    x.req("PATCH", f"/users/{boss['id']}", {"phone": "+91 " + x.man["phone"]})
    x.choose(boss["id"])
    b = x.bill()
    assert len(x.of(b)["people"]) == 1
    x.choose(on=False)
    x.choose(boss["id"], on=False)
    x.minute()
    assert not meta.sent and x.of(b)["people"][0]["status"] == "stopped"


def test_who_may_do_what(s, meta):
    for h in (s.staff, s.manager, s.admin):
        assert client.get(f"{s.base}/connections", headers=h).status_code == 403
        assert client.put(f"{s.base}/connections/whatsapp", headers=h, json={"key": KEY}).status_code == 403
        assert client.put(f"{s.base}/settings/credentials/whatsapp_api_key", headers=h, json={"value": KEY}).status_code == 403
        assert client.post(f"{s.base}/connections/whatsapp/test", headers=h, json={}).status_code == 403
    for h, code in ((s.staff, 403), (s.manager, 403), (s.admin, 200)):
        assert client.get(f"{s.base}/whatsapp/people", headers=h).status_code == code
    b = s.bill()
    assert client.get(f"{s.base}/whatsapp/orders/{b['id']}", headers=s.staff).status_code == 403
    other = S()
    assert client.get(f"{other.base}/whatsapp/orders/{b['id']}", headers=other.h).status_code == 404
    s.minute()


def test_the_key_is_never_shown_and_the_history_has_no_value(s, meta):
    r = client.get(f"{s.base}/connections", headers=s.h)
    assert r.json()["keys"] == {"key": KEY[-4:], "phone_id": PID[-4:], "secret": SECRET[-4:]} and r.json()["ready"]
    assert KEY not in r.text and SECRET not in r.text and "WhatsApp changed: access key" in r.text
    ok = s.req("POST", "/connections/whatsapp/test", {})
    assert ok == {"ok": True, "say": "Harisree +91 90000 00000 works."} and not meta.sent


@pytest.mark.parametrize("field, bad", [("key", "short"), ("phone_id", "+91 98765"), ("secret", "xyz"), ("message_name", "My Message"), ("language", "English")])
def test_wrong_things_are_refused_in_plain_words(s, field, bad):
    r = client.put(f"{s.base}/connections/whatsapp", headers=s.h, json={field: bad})
    assert r.status_code == 422 and r.json()["detail"]["field"] == field
    assert client.put(f"{s.base}/connections/whatsapp", headers=s.h, json={"key": "  "}).status_code == 422


def test_a_person_must_have_agreed_and_have_a_number(s):
    assert client.put(f"{s.base}/whatsapp/people/{s.man['id']}", headers=s.h, json={"on": True}).status_code == 422
    assert client.put(f"{s.base}/whatsapp/people/{uuid.uuid4()}", headers=s.h, json={"on": True, "agreed": True}).status_code == 404


def test_meta_proves_the_address(s):
    word = s.req("GET", "/connections")["report_word"]
    q = {"hub.mode": "subscribe", "hub.verify_token": word, "hub.challenge": "12345"}
    assert client.get(f"/v1/whatsapp/webhook/{s.bid}", params=q).text == "12345"
    assert client.get(f"/v1/whatsapp/webhook/{s.bid}", params={**q, "hub.verify_token": "x"}).status_code == 403
    assert client.get(f"/v1/whatsapp/webhook/{s.bid}", params={**q, "hub.verify_token": "é"}).status_code == 403


def test_a_name_with_signs_does_not_break_the_pdf(s, meta):
    b = client.post(f"{s.base}/trade-purchases", headers=s.h, json={
        "supplier_id": s.sup, "purchase_date": datetime.now().date().isoformat(), "status": "confirmed", "force_duplicate": True,
        "lines": [{"catalog_item_id": s.iid, "item_name": "A & B <b>\n\tX", "qty": "1.5", "unit": "piece", "purchase_rate": "1", "landing_cost": "1"}]}).json()
    assert s.minute() == 1, s.of(b)


def test_the_server_makes_its_own_alert_keys(s, monkeypatch):
    from app.config import get_settings
    from app.services.push_sender import alert_keys

    cfg = get_settings()
    monkeypatch.setattr(cfg, "vapid_private_key", "")
    monkeypatch.setattr(cfg, "vapid_public_key", "")
    bid = uuid.UUID(s.bid)
    assert run(lambda db: alert_keys(db, bid)) is None  # never in tests
    monkeypatch.setattr(cfg, "app_env", "production")
    one, two = run(lambda db: alert_keys(db, bid)), run(lambda db: alert_keys(db, bid))
    assert one == two and len(one[1]) == 87
    from py_vapid import Vapid

    Vapid.from_string(one[0])
    monkeypatch.setattr(cfg, "app_env", "test")
    assert client.get(f"/v1/push/public-key?business_id={s.bid}", headers=s.h).json() == {"public_key": one[1]}
