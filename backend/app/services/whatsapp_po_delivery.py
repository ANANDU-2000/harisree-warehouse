"""New orders to staff on WhatsApp, by themselves, through Meta's own service.

The owner or an admin saves a purchase, and every person who was chosen (Users, "Send new orders") gets a PDF without prices one minute later,
so a bill that is undone or corrected at once is never sent. A row in ``whatsapp_delivery_logs`` is one message to one person:

waiting -> sending -> sent -> delivered -> read      failed: with the reason in plain words      stopped: the bill was undone before it went

Outside 24 hours after a person wrote to us, Meta takes only a message it approved before ("template"), so that is what is always used.
Meta's delivery reports come to ``/v1/whatsapp/webhook/{business}`` and count only with Meta's signature.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import re
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

import httpx
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.models import Membership, TradePurchase, TradePurchaseLine, User
from app.models.business import Business
from app.models.learning import BusinessSetting
from app.models.owner_ops import WhatsAppDeliveryLog as Log
from app.services.export_files import build_staff_order_pdf
from app.services.provider_credentials import resolve_key

logger = logging.getLogger(__name__)

KEY, PHONE_ID, SECRET = "whatsapp_api_key", "whatsapp_phone_number_id", "whatsapp_app_secret"
PEOPLE, SETUP = "whatsapp_people", "whatsapp_setup"
MESSAGE = "harisree_order"
TEXT = "Harisree order {{1}} from {{2}} is {{3}}. Items: {{4}}. The full list is in the PDF above."
WAIT = timedelta(minutes=1)
AGAIN = (timedelta(minutes=1), timedelta(minutes=5), timedelta(minutes=20))  # then it has failed
TOO_OLD = timedelta(hours=24)
RANK = {"waiting": 0, "sending": 1, "sent": 2, "delivered": 3, "read": 4}
SENDERS = ("owner", "admin", "super_admin")
TRANSPORT: httpx.AsyncBaseTransport | None = None  # tests put a pretend Meta here
UNSURE = "WhatsApp gave no clear answer. It may have arrived: ask, then send again."

WHY = {
    190: "The WhatsApp key is no longer valid. Put a new one in Settings, Connections.",
    10: "The WhatsApp key may not send messages. Make it again in Meta with both WhatsApp permissions.",
    200: "The WhatsApp key may not send messages. Make it again in Meta with both WhatsApp permissions.",
    100: "Meta did not accept it. Check the phone number ID and the message name in Settings, Connections.",
    132000: "The approved message has a different number of blanks. Copy the text from Settings, Connections again.",
    132001: "Meta has not approved this message yet, or its name or language is different.",
    132012: "The approved message is different. Copy the text from Settings, Connections again.",
    132015: "Meta has paused this message. Look at it in WhatsApp Manager.",
    132016: "Meta has switched this message off. Make a new one in WhatsApp Manager.",
    131026: "This number is not on WhatsApp, or the person must update WhatsApp.",
    131021: "This is the shop's own sending number.",
    131030: "This number is not on Meta's test list. Add it in Meta, or finish the business setup.",
    131042: "Meta has a payment problem on the account. Look at billing in Meta.",
    131031: "Meta has locked the WhatsApp account.",
    131037: "Meta has not approved the shop's WhatsApp name yet.",
    131045: "The sending number is not registered with Meta yet.",
    133010: "The sending number is not registered with Meta yet.",
    131047: "Meta takes only the approved message for this person.",
    131049: "Meta held it back for now, because this person got many messages.",
    131050: "The person has stopped messages from the shop.",
}
KEY_TROUBLE = {190, 10, 200, 131042, 131031, 131045, 133010}
LATER = {1, 2, 4, 80007, 130429, 131000, 131016, 131048, 131056, 131057, 133004}  # busy or resting: try again


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _utc(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def number(phone: str | None) -> str | None:
    """The number as WhatsApp wants it: country first, digits only. Ten digits are an Indian mobile number."""
    d = re.sub(r"\D", "", phone or "")
    d = d[2:] if d.startswith("00") else d[1:] if len(d) == 11 and d[0] == "0" else d
    if len(d) == 10:
        return f"91{d}" if d[0] in "6789" else None
    if d.startswith("91"):
        return d if len(d) == 12 and d[2] in "6789" else None
    return d if 11 <= len(d) <= 15 else None


# ---------------------------------------------------------------- settings: keys, message, people

async def _setting(db: AsyncSession, business_id: uuid.UUID, key: str) -> dict[str, Any]:
    row = await db.get(BusinessSetting, (business_id, key), populate_existing=True)
    return dict(row.value or {}) if row else {}


async def _keep(db: AsyncSession, business_id: uuid.UUID, key: str, value: dict[str, Any]) -> None:
    row = await db.get(BusinessSetting, (business_id, key))
    if row is None:
        db.add(BusinessSetting(business_id=business_id, key=key, value=value))
    else:
        row.value = value
    await db.commit()


async def message(db: AsyncSession, business_id: uuid.UUID) -> dict[str, str]:
    s = await _setting(db, business_id, SETUP)
    return {"name": s.get("name") or MESSAGE, "language": s.get("language") or "en"}


async def set_message(db: AsyncSession, business_id: uuid.UUID, name: str, language: str) -> None:
    await _keep(db, business_id, SETUP, {"name": name, "language": language})


async def keys(db: AsyncSession, business_id: uuid.UUID) -> tuple[str, str] | None:
    key, pid = await resolve_key(db, business_id, KEY, None), await resolve_key(db, business_id, PHONE_ID, None)
    return (key, pid) if key and pid else None


async def _team(db: AsyncSession, business_id: uuid.UUID) -> list[tuple[User, str]]:
    rows = (await db.execute(
        select(User, Membership.role).join(Membership, Membership.user_id == User.id)
        .where(Membership.business_id == business_id, User.deleted_at.is_(None), User.is_active.is_(True), User.is_blocked.is_(False)).order_by(User.name)
    )).all()
    return [(u, r) for u, r in rows]


async def people(db: AsyncSession, business_id: uuid.UUID) -> list[dict[str, Any]]:
    chosen = await _setting(db, business_id, PEOPLE)
    return [{"id": str(u.id), "name": u.name or u.username or "User", "role": r, "phone": u.phone, "number_ok": number(u.phone) is not None, "on": str(u.id) in chosen}
            for u, r in await _team(db, business_id)]


async def choose(db: AsyncSession, business_id: uuid.UUID, user_id: uuid.UUID, on: bool, by: uuid.UUID) -> None:
    chosen = await _setting(db, business_id, PEOPLE)
    if on:
        chosen[str(user_id)] = {"agreed_at": _now().isoformat(), "asked_by": str(by)}
    else:
        chosen.pop(str(user_id), None)
    await _keep(db, business_id, PEOPLE, chosen)


def verify_word(business_id: uuid.UUID) -> str:
    """What Meta must send back when it is told our address. Made from the server's own secret, so nothing has to be stored."""
    return hmac.new(get_settings().jwt_secret.encode(), f"whatsapp-webhook:{business_id}".encode(), hashlib.sha256).hexdigest()[:32]


# ---------------------------------------------------------------- what goes out

def _live(p: TradePurchase) -> bool:
    return (p.status or "") not in ("draft", "saved", "deleted")


async def _receivers(db: AsyncSession, business_id: uuid.UUID) -> list[tuple[User, str | None]]:
    chosen, seen, out = await _setting(db, business_id, PEOPLE), set(), []
    for u, _r in await _team(db, business_id):
        n = number(u.phone)
        if str(u.id) in chosen and (n is None or n not in seen):  # one number, one message
            seen.add(n)
            out.append((u, n))
    return out


async def queue(db: AsyncSession, business_id: uuid.UUID, purchase_id: uuid.UUID, *, now: bool = False) -> int:
    if await keys(db, business_id) is None:
        return 0
    busy = {r.staff_id for r in (await db.execute(select(Log).where(Log.business_id == business_id, Log.po_id == purchase_id, Log.status.in_(("waiting", "sending"))))).scalars()}
    n = 0
    for u, num in await _receivers(db, business_id):
        if u.id in busy:
            continue
        db.add(Log(business_id=business_id, po_id=purchase_id, staff_id=u.id, recipient_number=num, attempt_count=0, status="waiting" if num else "failed",
                   error_message=None if num else "No WhatsApp number. Add it in Settings, Users.", send_after=_now() if now else _now() + WAIT))
        n += 1
    await db.commit()
    return n


async def order_saved(db: AsyncSession, business_id: uuid.UUID, role: str | None, bill: Any) -> None:
    """After a purchase is saved. Never lets a message problem turn into a purchase problem."""
    if (role or "").lower() not in SENDERS or str(getattr(bill, "status", "")) in ("draft", "saved"):
        return
    try:
        await queue(db, business_id, bill.id)
    except Exception:  # noqa: BLE001
        logger.warning("order message could not be prepared", exc_info=True)
        await db.rollback()


class Refused(Exception):
    def __init__(self, say: str, code: int = 0, later: bool = False):
        super().__init__(say)
        self.code, self.later = code, later


def _refusal(res: httpx.Response) -> Refused:
    try:
        err = res.json().get("error") or {}
    except ValueError:
        err = {}
    code = int(err.get("code") or 0) if str(err.get("code") or "0").isdigit() else 0
    later = code in LATER or (code not in WHY and (res.status_code >= 500 or res.status_code == 429))
    return Refused(WHY.get(code) or f"WhatsApp did not take it (Meta says {code or res.status_code}).", code, later)


def _client(key: str) -> httpx.AsyncClient:
    return httpx.AsyncClient(base_url=get_settings().whatsapp_graph_url.rstrip("/") + "/", headers={"Authorization": f"Bearer {key}"}, timeout=30, transport=TRANSPORT)


async def _post(client: httpx.AsyncClient, path: str, **kw: Any) -> dict[str, Any]:
    res = await client.post(path, **kw)
    if res.status_code >= 300:
        raise _refusal(res)
    return res.json()


async def _send(key: str, phone_id: str, to: str, msg: dict[str, str], words: list[str], pdf: bytes, filename: str) -> str:
    """Returns Meta's id of the message. Raises Refused."""
    async with _client(key) as client:
        try:
            up = await _post(client, f"{phone_id}/media", data={"messaging_product": "whatsapp", "type": "application/pdf"}, files={"file": (filename, pdf, "application/pdf")})
        except httpx.HTTPError as e:
            raise Refused("No connection to WhatsApp.", later=True) from e
        try:
            out = await _post(client, f"{phone_id}/messages", json={
                "messaging_product": "whatsapp", "recipient_type": "individual", "to": to, "type": "template",
                "template": {"name": msg["name"], "language": {"code": msg["language"]}, "components": [
                    {"type": "header", "parameters": [{"type": "document", "document": {"id": str(up["id"]), "filename": filename}}]},
                    {"type": "body", "parameters": [{"type": "text", "text": w} for w in words]},
                ]},
            })
        except (httpx.ConnectError, httpx.ConnectTimeout) as e:
            raise Refused("No connection to WhatsApp.", later=True) from e
        except httpx.HTTPError as e:  # it went out, the answer did not come back: sending again could make two
            raise Refused(UNSURE) from e
    try:
        return str(out["messages"][0]["id"])
    except (KeyError, IndexError, TypeError) as e:
        raise Refused(UNSURE) from e


def _word(s: Any, most: int) -> str:
    """Meta refuses new lines, tabs and many spaces inside a blank."""
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    return (s if len(s) <= most else s[: most - 1].rstrip() + "…") or "-"


def _g(x: Any) -> str:
    return f"{Decimal(x or 0):f}".rstrip("0").rstrip(".") if "." in f"{Decimal(x or 0):f}" else f"{Decimal(x or 0):f}"


def words_of(p: TradePurchase, lines: list[TradePurchaseLine], how: str) -> list[str]:
    parts = [f"{_word(x.item_name, 60)} {_g(x.qty)} {x.unit}" for x in lines]
    items = ", ".join(parts[:4]) + (f" and {len(parts) - 4} more" if len(parts) > 4 else "")
    return [_word(p.human_id, 40), _word(p.supplier_row.name if p.supplier_row else "a supplier", 80), how, _word(items, 300)]


async def _purchase(db: AsyncSession, business_id: uuid.UUID, purchase_id: uuid.UUID) -> TradePurchase | None:
    return (await db.execute(
        select(TradePurchase).where(TradePurchase.id == purchase_id, TradePurchase.business_id == business_id)
        .options(selectinload(TradePurchase.supplier_row), selectinload(TradePurchase.broker_row)).execution_options(populate_existing=True)
    )).scalar_one_or_none()


async def _shop(db: AsyncSession, business_id: uuid.UUID) -> str:
    b = await db.get(Business, business_id)
    return ((getattr(b, "branding_title", None) or "").strip() or (b.name or "").strip() or "Harisree") if b else "Harisree"


async def _reached(db: AsyncSession, row: Log) -> datetime | None:
    """When this person last got this order."""
    at = (await db.execute(select(Log.last_attempted_at).where(
        Log.business_id == row.business_id, Log.po_id == row.po_id, Log.staff_id == row.staff_id, Log.id != row.id, Log.status.in_(("sent", "delivered", "read"))
    ).order_by(Log.created_at.desc()).limit(1))).scalar_one_or_none()
    return _utc(at) if at else None


async def _deliver(db: AsyncSession, row: Log) -> None:
    if _now() - _utc(row.created_at) > TOO_OLD:
        raise Refused("Not sent in time: the server was off or had no internet.")
    user = next((u for u, _n in await _receivers(db, row.business_id) if u.id == row.staff_id), None)
    p = await _purchase(db, row.business_id, row.po_id)
    before = await _reached(db, row)
    if p is None or not _live(p) or (p.status == "cancelled" and before is None):
        row.status, row.error_message = "stopped", "The bill was undone before it was sent."
        return
    if user is None:
        row.status, row.error_message = "stopped", "This person does not get orders any more."
        return
    row.recipient_number = number(user.phone)
    if row.recipient_number is None:
        raise Refused("No WhatsApp number. Add it in Settings, Users.")
    k = await keys(db, row.business_id)
    if k is None:
        raise Refused("WhatsApp is not set up any more. See Settings, Connections.")
    how = "cancelled" if p.status == "cancelled" else "changed" if before and _utc(p.updated_at) > before else "new"
    lines = list((await db.execute(select(TradePurchaseLine).where(TradePurchaseLine.trade_purchase_id == p.id))).scalars())
    pdf = build_staff_order_pdf(business_label=await _shop(db, row.business_id), purchase=p, lines=lines, how=how)
    row.message_id = await _send(*k, row.recipient_number, await message(db, row.business_id), words_of(p, lines, how), pdf, f"Order_{re.sub(r'[^A-Za-z0-9-]+', '-', p.human_id or 'order')}.pdf")
    row.status, row.error_message = "sent", None


async def send_due(db: AsyncSession, most: int = 20) -> int:
    """Every minute. A message is taken by one worker only, and one that was cut off half way is never sent twice."""
    await db.execute(update(Log).where(Log.status == "sending", Log.last_attempted_at < _now() - timedelta(minutes=5)).values(status="failed", error_message=UNSURE))
    await db.commit()
    due = (await db.execute(select(Log.id).where(Log.status == "waiting", (Log.send_after.is_(None)) | (Log.send_after <= _now())).order_by(Log.created_at).limit(most))).scalars().all()
    done = 0
    for id_ in due:
        took = await db.execute(update(Log).where(Log.id == id_, Log.status == "waiting").values(status="sending", last_attempted_at=_now(), attempt_count=Log.attempt_count + 1))
        await db.commit()
        if not took.rowcount:
            continue
        row = await db.get(Log, id_, populate_existing=True)
        code = 0
        try:
            await _deliver(db, row)
        except Refused as e:
            code = e.code
            tries = row.attempt_count - 1
            if e.later and tries < len(AGAIN):
                row.status, row.send_after = "waiting", _now() + AGAIN[tries]
            else:
                row.status = "failed"
            row.error_message = str(e)
        except Exception as e:  # noqa: BLE001 - one bad order must not hold up the others
            logger.error("order message failed: %s", type(e).__name__, exc_info=True)
            await db.rollback()
            row = await db.get(Log, id_, populate_existing=True)
            row.status, row.error_message = "failed", "The order PDF could not be made."
        await db.commit()
        done += row.status == "sent"
        if row.status == "failed":
            await _tell(db, row, code)
    return done


async def _tell(db: AsyncSession, row: Log, code: int) -> None:
    from app.services import notification_emitter as N

    try:
        u, p = await db.get(User, row.staff_id) if row.staff_id else None, await db.get(TradePurchase, row.po_id)
        broken = code in KEY_TROUBLE
        await N.tell_leads(
            db, business_id=row.business_id, only_owner=broken, kind="whatsapp_failed",
            title="WhatsApp orders are not going out" if broken else f"Order {p.human_id if p else ''} did not reach {(u.name if u else None) or 'a person'}",
            body=row.error_message or "", priority=N.PRIORITY_HIGH, category=N.CATEGORY_SYSTEM if broken else N.CATEGORY_PURCHASE,
            dedupe_key=f"whatsapp:{code}:{_now():%Y-%m-%d}" if broken else f"whatsapp:{row.id}",
            action_route="/settings/credentials" if broken else f"/purchase/detail/{row.po_id}",
        )
        await db.commit()
    except Exception:  # noqa: BLE001
        logger.warning("whatsapp alert failed", exc_info=True)
        await db.rollback()


# ---------------------------------------------------------------- the bill page

async def of_bill(db: AsyncSession, business_id: uuid.UUID, purchase_id: uuid.UUID) -> dict[str, Any]:
    """Newest message for each person, and whether the bill changed after it."""
    rows = (await db.execute(select(Log, User.name).join(User, User.id == Log.staff_id, isouter=True).where(Log.business_id == business_id, Log.po_id == purchase_id).order_by(Log.created_at.desc()))).all()
    p = await _purchase(db, business_id, purchase_id)
    newest: dict[Any, dict[str, Any]] = {}
    told = None
    for r, name in rows:
        if r.status in RANK and RANK[r.status] >= 2 and r.last_attempted_at:
            told = max(told or _utc(r.last_attempted_at), _utc(r.last_attempted_at))
        newest.setdefault(r.staff_id, {"id": str(r.id), "name": name or "User", "status": r.status, "say": r.error_message, "at": (r.last_attempted_at or r.created_at).isoformat()})
    waiting = any(x["status"] in ("waiting", "sending") for x in newest.values())
    tell = None
    if p is not None and told and not waiting and _utc(p.updated_at) > told and (p.delivery_status or "") != "stock_committed":
        tell = "cancelled" if p.status == "cancelled" else "changed"
    ready = await keys(db, business_id) is not None
    return {"on": ready and any(True for _ in await _receivers(db, business_id)), "ready": ready, "people": list(newest.values()), "tell": tell}


async def send_again(db: AsyncSession, business_id: uuid.UUID, row_id: uuid.UUID) -> bool:
    took = await db.execute(update(Log).where(Log.id == row_id, Log.business_id == business_id, Log.status.in_(("failed", "stopped"))).values(
        status="waiting", attempt_count=0, error_message=None, message_id=None, send_after=_now(), created_at=_now()))
    await db.commit()
    return bool(took.rowcount)


# ---------------------------------------------------------------- Meta's reports, and the test button

def signed(raw: bytes, header: str | None, secret: str | None) -> bool:
    if not secret or not header or not header.startswith("sha256="):
        return False
    return hmac.compare_digest(hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest(), header[7:])


async def reports(db: AsyncSession, business_id: uuid.UUID, data: dict[str, Any]) -> int:
    """Late, twice or in the wrong order: a report can only move a message forward."""
    n = 0
    for st in [s for e in data.get("entry") or [] for c in e.get("changes") or [] for s in (c.get("value") or {}).get("statuses") or []]:
        row = (await db.execute(select(Log).where(Log.business_id == business_id, Log.message_id == str(st.get("id"))))).scalar_one_or_none()
        new = str(st.get("status"))
        if row is None:
            continue
        if new in RANK and RANK[new] > RANK.get(row.status, 1):
            row.status, row.error_message = new, None
            n += 1
        elif new == "failed" and row.status in ("sending", "sent"):
            err = (st.get("errors") or [{}])[0]
            code = int(err.get("code") or 0) if str(err.get("code") or "0").isdigit() else 0
            row.status, row.error_message = "failed", WHY.get(code) or f"WhatsApp could not deliver it (Meta says {code})."
            await db.commit()
            await _tell(db, row, code)
            n += 1
    await db.commit()
    return n


async def check(db: AsyncSession, business_id: uuid.UUID) -> str:
    """Asks Meta whether the key and the number belong together. Sends nothing."""
    k = await keys(db, business_id)
    if k is None:
        raise Refused("Put in the key and the phone number ID first.")
    try:
        async with _client(k[0]) as c:
            res = await c.get(k[1], params={"fields": "verified_name,display_phone_number"})
    except httpx.HTTPError as e:
        raise Refused("No connection to WhatsApp.") from e
    if res.status_code >= 300:
        raise _refusal(res)
    d = res.json()
    return " ".join(x for x in (d.get("verified_name"), d.get("display_phone_number")) if x) or "The number"


async def send_test(db: AsyncSession, business_id: uuid.UUID, phone: str | None) -> None:
    from types import SimpleNamespace

    k, to = await keys(db, business_id), number(phone)
    if k is None:
        raise Refused("Put in the key and the phone number ID first.")
    if to is None:
        raise Refused("Your own phone number is missing. Add it in Settings, Users.")
    p = SimpleNamespace(human_id="TEST-1", purchase_date=_now().date(), supplier_row=SimpleNamespace(name="Test supplier", phone=None), broker_row=None)
    pdf = build_staff_order_pdf(business_label=await _shop(db, business_id), purchase=p, lines=[SimpleNamespace(item_name="Test item 50 KG", qty=Decimal(2), unit="bag", total_weight=Decimal(100))], how="new")
    await _send(*k, to, await message(db, business_id), ["TEST-1", "Test supplier", "a test", "Test item 50 KG 2 bag"], pdf, "Order_TEST.pdf")
