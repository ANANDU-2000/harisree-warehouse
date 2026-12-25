"""Settings, Connections: the WhatsApp keys (the owner only), who gets new orders, the messages of one bill, and the address Meta reports to."""
from __future__ import annotations

import asyncio
import hmac
import json
import re
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import get_current_user, require_membership, require_role
from app.models import Membership, TradePurchase, User
from app.models.admin_audit_log import AdminAuditLog
from app.models.owner_ops import ProviderCredential
from app.services import connected_ai as C
from app.services import provider_credentials as pc
from app.services import whatsapp_po_delivery as W

router = APIRouter(prefix="/v1/businesses/{business_id}", tags=["connections"])
meta = APIRouter(prefix="/v1/whatsapp", tags=["connections"])
Db = Annotated[AsyncSession, Depends(get_db)]
Me = Annotated[User, Depends(get_current_user)]
Head = Annotated[Membership, Depends(require_role("owner", "admin", "super_admin"))]
Lead = Annotated[Membership, Depends(require_role("owner", "admin", "manager", "super_admin"))]

FIELDS = {"key": W.KEY, "phone_id": W.PHONE_ID, "secret": W.SECRET}
MAX_REPORT = 1_000_000


def _owner(m: Annotated[Membership, Depends(require_membership)]) -> Membership:
    if (m.role or "").lower() != "owner":
        raise HTTPException(403, "Only the owner can see and change this.")
    return m


Owner = Annotated[Membership, Depends(_owner)]


async def _log(db: AsyncSession, business_id: uuid.UUID, user: User, what: str, about: str) -> None:
    db.add(AdminAuditLog(actor=str(user.id), action=what, resource_type="whatsapp", resource_id=about, details={"business_id": str(business_id)}, note="value never logged"))
    await db.commit()


SAID = {
    "ai_key_saved": "AI key saved", "ai_key_removed": "AI key removed", "ai_models_saved": "AI models changed", "provider_credential_upsert": "Key saved",
    "whatsapp_saved": "WhatsApp changed", "whatsapp_removed": "WhatsApp key removed", "whatsapp_person_on": "Orders on WhatsApp switched on for", "whatsapp_person_off": "Orders on WhatsApp switched off for",
}
ABOUT = {"key": "access key", "phone_id": "phone number ID", "secret": "app secret", "message": "message name", "gemini": "Google AI", "groq": "Groq", "openrouter": "OpenRouter"}


async def _history(db: AsyncSession, business_id: uuid.UUID) -> list[dict[str, Any]]:
    rows = (await db.execute(select(AdminAuditLog).where(AdminAuditLog.resource_type.in_(("whatsapp", "ai_setup", "provider_credential"))).order_by(AdminAuditLog.created_at.desc()).limit(200))).scalars().all()
    rows = [r for r in rows if (r.details or {}).get("business_id") == str(business_id)][:15]
    ids = {uuid.UUID(x) for r in rows for x in (r.actor, r.resource_id or "") if re.fullmatch(r"[0-9a-f-]{36}", x or "")}
    names = {str(u): n for u, n in (await db.execute(select(User.id, User.name).where(User.id.in_(ids)))).all()} if ids else {}
    return [{"at": r.created_at.isoformat(), "who": names.get(r.actor) or "Someone", "what": f"{SAID.get(r.action, 'Changed')}: {names.get(r.resource_id or '') or ', '.join(ABOUT.get(x, x) for x in (r.resource_id or '').split(','))}"} for r in rows]


async def _view(db: AsyncSession, business_id: uuid.UUID, request: Request) -> dict[str, Any]:
    kept = {k["credential_type"]: k["last_4_chars"] for k in await pc.list_credentials(db, business_id)}
    msg = await W.message(db, business_id)
    return {
        "keys": {n: kept.get(t) for n, t in FIELDS.items()},  # the last four letters, or nothing
        "ready": await W.keys(db, business_id) is not None,
        "message_name": msg["name"], "language": msg["language"], "message_text": W.TEXT,
        "report_address": f"{C.base_url(request)}/v1/whatsapp/webhook/{business_id}", "report_word": W.verify_word(business_id),
        "people": await W.people(db, business_id), "history": await _history(db, business_id),
    }


@router.get("/connections")
async def read(business_id: uuid.UUID, _m: Owner, db: Db, request: Request) -> dict[str, Any]:
    return await _view(db, business_id, request)


class WhatsAppIn(BaseModel):
    key: str | None = Field(None, max_length=1000)
    phone_id: str | None = Field(None, max_length=60)
    secret: str | None = Field(None, max_length=200)
    message_name: str | None = Field(None, max_length=200)
    language: str | None = Field(None, max_length=12)


RULES = {
    "key": (r"[A-Za-z0-9_\-.]{20,1000}", "This does not look like an access key. Copy the whole key from Meta."),
    "phone_id": (r"\d{5,25}", "The phone number ID has only digits. It is not the phone number itself."),
    "secret": (r"[0-9a-fA-F]{32}", "The app secret has 32 letters and digits. Copy it from App settings, Basic."),
    "message_name": (r"[a-z0-9_]{1,200}", "The message name has only small letters, digits and _."),
    "language": (r"[a-z]{2,3}(_[A-Z]{2})?", "The language is written like en or en_US."),
}


@router.put("/connections/whatsapp")
async def save(business_id: uuid.UUID, body: WhatsAppIn, _m: Owner, user: Me, db: Db, request: Request) -> dict[str, Any]:
    given = {k: v.strip() for k, v in body.model_dump(exclude_none=True).items() if v and v.strip()}
    for k, v in given.items():
        if not re.fullmatch(RULES[k][0], v):
            raise HTTPException(422, {"code": "connections", "field": k, "message": RULES[k][1]})
    if not given:
        raise HTTPException(422, {"code": "connections", "message": "Nothing was filled in."})
    for name, kind in FIELDS.items():
        if name in given:
            await pc.upsert_credential(db, business_id=business_id, credential_type=kind, value=given[name], updated_by=user.id)
    if "message_name" in given or "language" in given:
        now = await W.message(db, business_id)
        await W.set_message(db, business_id, given.get("message_name", now["name"]), given.get("language", now["language"]))
    about = [k for k in FIELDS if k in given] + (["message"] if {"message_name", "language"} & set(given) else [])
    await _log(db, business_id, user, "whatsapp_saved", ",".join(about))
    return await _view(db, business_id, request)


@router.delete("/connections/whatsapp")
async def forget(business_id: uuid.UUID, _m: Owner, user: Me, db: Db, request: Request) -> dict[str, Any]:
    await db.execute(delete(ProviderCredential).where(ProviderCredential.business_id == business_id, ProviderCredential.credential_type.in_(tuple(FIELDS.values()))))
    await _log(db, business_id, user, "whatsapp_removed", ",".join(FIELDS))
    return await _view(db, business_id, request)


class TestIn(BaseModel):
    send: bool = False


@router.post("/connections/whatsapp/test")
async def test(business_id: uuid.UUID, body: TestIn, _m: Owner, user: Me, db: Db) -> dict[str, Any]:
    """Asks Meta about the number; with ``send`` a sample order goes to the owner's own number, to nobody else."""
    try:
        found = await W.check(db, business_id)
        if body.send:
            await W.send_test(db, business_id, user.phone)
    except W.Refused as e:
        return {"ok": False, "say": str(e)}
    return {"ok": True, "say": "Sent. Look at your WhatsApp." if body.send else f"{found} works."}


# ---------------------------------------------------------------- who gets new orders

@router.get("/whatsapp/people")
async def people(business_id: uuid.UUID, _m: Head, db: Db) -> list[dict[str, Any]]:
    return await W.people(db, business_id)


class PersonIn(BaseModel):
    on: bool
    agreed: bool = False


@router.put("/whatsapp/people/{user_id}")
async def choose(business_id: uuid.UUID, user_id: uuid.UUID, body: PersonIn, _m: Head, user: Me, db: Db) -> list[dict[str, Any]]:
    who = next((p for p in await W.people(db, business_id) if p["id"] == str(user_id)), None)
    if who is None:
        raise HTTPException(404, "This person is not in the shop.")
    if body.on and not body.agreed:
        raise HTTPException(422, {"code": "ask_first", "message": "Ask this person first. WhatsApp allows messages only to people who agreed."})
    if body.on and not who["number_ok"]:
        raise HTTPException(422, {"code": "no_number", "message": "This person has no mobile number that works on WhatsApp. Add it first."})
    await W.choose(db, business_id, user_id, body.on, user.id)
    await _log(db, business_id, user, "whatsapp_person_on" if body.on else "whatsapp_person_off", str(user_id))
    return await W.people(db, business_id)


# ---------------------------------------------------------------- the messages of one bill

async def _bill(db: AsyncSession, business_id: uuid.UUID, purchase_id: uuid.UUID) -> None:
    if (await db.execute(select(TradePurchase.id).where(TradePurchase.id == purchase_id, TradePurchase.business_id == business_id))).first() is None:
        raise HTTPException(404, "Purchase not found")


@router.get("/whatsapp/orders/{purchase_id}")
async def of_bill(business_id: uuid.UUID, purchase_id: uuid.UUID, _m: Lead, db: Db) -> dict[str, Any]:
    await _bill(db, business_id, purchase_id)
    return await W.of_bill(db, business_id, purchase_id)


@router.post("/whatsapp/orders/{purchase_id}/tell")
async def tell(business_id: uuid.UUID, purchase_id: uuid.UUID, _m: Lead, db: Db) -> dict[str, Any]:
    """The bill was changed or cancelled after they got it: one tap tells them."""
    await _bill(db, business_id, purchase_id)
    if (await W.of_bill(db, business_id, purchase_id))["tell"] is None:
        raise HTTPException(409, "They already have the newest order.")
    await W.queue(db, business_id, purchase_id, now=True)
    return await W.of_bill(db, business_id, purchase_id)


@router.post("/whatsapp/orders/{purchase_id}/again/{message_id}")
async def again(business_id: uuid.UUID, purchase_id: uuid.UUID, message_id: uuid.UUID, _m: Lead, db: Db) -> dict[str, Any]:
    await _bill(db, business_id, purchase_id)
    if not await W.send_again(db, business_id, message_id):
        raise HTTPException(409, "It is already on its way.")
    return await W.of_bill(db, business_id, purchase_id)


# ---------------------------------------------------------------- Meta calls this

@meta.get("/webhook/{business_id}")
async def prove(business_id: uuid.UUID, request: Request) -> Response:
    q = request.query_params
    if q.get("hub.mode") != "subscribe" or not hmac.compare_digest((q.get("hub.verify_token") or "").encode(), W.verify_word(business_id).encode()):
        raise HTTPException(403, "Not allowed")
    return Response(re.sub(r"[^A-Za-z0-9_-]", "", q.get("hub.challenge") or "")[:200], media_type="text/plain")


@meta.post("/webhook/{business_id}")
async def report(business_id: uuid.UUID, request: Request, db: Db) -> dict[str, bool]:
    if int(request.headers.get("content-length") or 0) > MAX_REPORT:
        raise HTTPException(413, "Too large")
    raw = await request.body()
    if not W.signed(raw, request.headers.get("x-hub-signature-256"), await pc.resolve_key(db, business_id, W.SECRET, None)):
        raise HTTPException(403, "Not allowed")
    try:
        data = json.loads(raw)
    except ValueError:
        raise HTTPException(400, "Not readable") from None
    if isinstance(data, dict) and await W.reports(db, business_id, data) == 0 and b'"statuses"' in raw:
        await asyncio.sleep(1)  # a report can be faster than our own note of the message
        await W.reports(db, business_id, data)
    return {"ok": True}
