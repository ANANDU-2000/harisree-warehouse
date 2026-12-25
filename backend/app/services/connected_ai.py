"""AI tools (Claude, ChatGPT) the owner allowed: who they are, their keys, and when a key stops.

A key opens only the /mcp address, never the app itself. Keys are random and only their hash is kept.
It stops at once when: disconnected, the switch is off, the password changed, the person is no longer owner, or is blocked."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models import ConnectedAI, ConnectedAIKey, Membership, User
from app.models.learning import BusinessSetting
from app.services.business_time import business_today

SWITCH = "connected_ai"
CODE_FOR = timedelta(minutes=5)
ACCESS_FOR = timedelta(hours=1)
REFRESH_FOR = timedelta(days=30)
RETRY = timedelta(seconds=60)  # the answer to a renewal was lost on the way: the same key may be sent once more
QUESTIONS_PER_HOUR = 120

# The only places a sign-in may go back to.
_BACK = [
    (re.compile(r"https://claude\.(ai|com)/api/mcp/auth_callback"), "Claude"),
    (re.compile(r"https://chatgpt\.com/connector_platform_oauth_redirect"), "ChatGPT"),
    (re.compile(r"https://chatgpt\.com/connector/oauth/[A-Za-z0-9_-]{1,200}"), "ChatGPT"),
]
_LOCAL_BACK = re.compile(r"http://(localhost|127\.0\.0\.1)(:\d{1,5})?/[A-Za-z0-9/_.-]*")
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "testserver"}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _utc(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _hash(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


def base_url(request: Any) -> str:
    """The address people use. The tunnel ends the https before us, so only a local address is http."""
    host = request.headers.get("host") or "localhost"
    return f"{'http' if (urlsplit('//' + host).hostname or '') in _LOCAL_HOSTS else 'https'}://{host}"


def tool_name(back: str, base: str) -> str | None:
    """Which AI tool a return address belongs to; None = not allowed. A tool on this computer only while testing on this computer."""
    for pattern, name in _BACK:
        if pattern.fullmatch(back):
            return name
    if (urlsplit(base).hostname or "") in _LOCAL_HOSTS and get_settings().app_env.lower() != "production" and _LOCAL_BACK.fullmatch(back):
        return "Test tool"
    return None


# ---------------------------------------------------------------- the tool introduces itself (nothing is stored)

def _sign(body: str) -> str:
    return base64.urlsafe_b64encode(hmac.new(b"connected-ai:" + get_settings().jwt_secret.encode(), body.encode(), hashlib.sha256).digest()).decode().rstrip("=")


def new_client_id(backs: list[str]) -> str:
    body = base64.urlsafe_b64encode(json.dumps(backs, separators=(",", ":")).encode()).decode().rstrip("=")
    return f"{body}.{_sign(body)}"


def client_backs(client_id: str) -> list[str] | None:
    body, _, sig = str(client_id or "").partition(".")
    if not sig or not hmac.compare_digest(sig.encode(), _sign(body).encode()):
        return None
    return json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))


# ---------------------------------------------------------------- the switch

async def is_on(db: AsyncSession, business_id: uuid.UUID) -> bool:
    row = await db.get(BusinessSetting, (business_id, SWITCH))
    return bool(row and row.value.get("on"))


async def set_on(db: AsyncSession, business_id: uuid.UUID, on: bool) -> None:
    row = await db.get(BusinessSetting, (business_id, SWITCH))
    if row:
        row.value = {"on": on}
    else:
        db.add(BusinessSetting(business_id=business_id, key=SWITCH, value={"on": on}))
    await db.commit()


# ---------------------------------------------------------------- keys

async def _key(db: AsyncSession, conn_id: uuid.UUID, kind: str, data: dict[str, Any], lasts: timedelta) -> str:
    key = f"hr_{kind}_{secrets.token_urlsafe(32)}"
    db.add(ConnectedAIKey(connected_ai_id=conn_id, kind=kind, key_hash=_hash(key), data=data, expires_at=_now() + lasts))
    await db.flush()
    return key


async def allow(db: AsyncSession, user: User, business_id: uuid.UUID, name: str, data: dict[str, Any]) -> str:
    """The owner pressed Allow: a code that works once, for five minutes."""
    old = select(ConnectedAI.id).where(ConnectedAI.business_id == business_id, ~ConnectedAI.id.in_(select(ConnectedAIKey.connected_ai_id).where(ConnectedAIKey.expires_at > _now())))
    await forget(db, list((await db.execute(old)).scalars()))
    conn = ConnectedAI(business_id=business_id, user_id=user.id, name=name)
    db.add(conn)
    await db.flush()
    code = await _key(db, conn.id, "code", {**data, "tv": int(user.token_version or 0)}, CODE_FOR)
    await db.commit()
    return code


async def forget(db: AsyncSession, ids: list[uuid.UUID]) -> None:
    if ids:
        await db.execute(delete(ConnectedAIKey).where(ConnectedAIKey.connected_ai_id.in_(ids)))
        await db.execute(delete(ConnectedAI).where(ConnectedAI.id.in_(ids)))


async def _find(db: AsyncSession, kind: str, key: str) -> tuple[ConnectedAIKey, ConnectedAI] | None:
    row = (await db.execute(select(ConnectedAIKey, ConnectedAI).join(ConnectedAI, ConnectedAI.id == ConnectedAIKey.connected_ai_id).where(ConnectedAIKey.key_hash == _hash(key), ConnectedAIKey.kind == kind))).first()
    return (row[0], row[1]) if row else None


async def _owner(db: AsyncSession, conn: ConnectedAI, tv: Any) -> tuple[User, Membership] | None:
    """The person behind a key, if everything still allows it."""
    user = await db.get(User, conn.user_id, populate_existing=True)
    if user is None or not user.is_active or getattr(user, "is_blocked", False) or getattr(user, "deleted_at", None) is not None or int(user.token_version or 0) != tv:
        return None
    m = (await db.execute(select(Membership).where(Membership.business_id == conn.business_id, Membership.user_id == conn.user_id))).scalar_one_or_none()
    return (user, m) if m is not None and m.role == "owner" and await is_on(db, conn.business_id) else None


async def _pair(db: AsyncSession, conn: ConnectedAI, data: dict[str, Any]) -> dict[str, Any]:
    keep = {k: data[k] for k in ("client", "resource", "tv")}
    await db.execute(delete(ConnectedAIKey).where(ConnectedAIKey.connected_ai_id == conn.id, ConnectedAIKey.expires_at < _now()).execution_options(synchronize_session=False))
    out = {"access_token": await _key(db, conn.id, "access", keep, ACCESS_FOR), "token_type": "Bearer", "expires_in": int(ACCESS_FOR.total_seconds()), "refresh_token": await _key(db, conn.id, "refresh", keep, REFRESH_FOR), "scope": "harisree"}
    await db.commit()
    return out


async def use_code(db: AsyncSession, code: str, client_id: str, back: str, verifier: str, resource: str) -> dict[str, Any] | None:
    found = await _find(db, "code", code)
    if found is None:
        return None
    row, conn = found
    d = row.data
    first = (await db.execute(update(ConnectedAIKey).where(ConnectedAIKey.id == row.id, ConnectedAIKey.used_at.is_(None)).values(used_at=_now()))).rowcount == 1
    if not first:  # a code used twice was copied by somebody: everything it opened is closed
        await forget(db, [conn.id])
        await db.commit()
        return None
    proof = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    good = _utc(row.expires_at) > _now() and d["client"] == _hash(client_id) and d["back"] == back and hmac.compare_digest(proof.encode(), str(d["challenge"]).encode()) and resource.rstrip("/") in ("", d["resource"])
    if not good or await _owner(db, conn, d["tv"]) is None:
        await forget(db, [conn.id])
        await db.commit()
        return None
    # Connecting the same AI tool again takes the place of the old connection.
    await forget(db, list((await db.execute(select(ConnectedAI.id).where(ConnectedAI.business_id == conn.business_id, ConnectedAI.user_id == conn.user_id, ConnectedAI.name == conn.name, ConnectedAI.id != conn.id))).scalars()))
    return await _pair(db, conn, d)


async def renew(db: AsyncSession, key: str, client_id: str) -> dict[str, Any] | None:
    found = await _find(db, "refresh", key)
    if found is None:
        return None
    row, conn = found
    if row.data["client"] != _hash(client_id) or _utc(row.expires_at) <= _now() or await _owner(db, conn, row.data["tv"]) is None:
        return None
    first = (await db.execute(update(ConnectedAIKey).where(ConnectedAIKey.id == row.id, ConnectedAIKey.used_at.is_(None)).values(used_at=_now()))).rowcount == 1
    if not first and _now() - _utc((await db.get(ConnectedAIKey, row.id, populate_existing=True)).used_at) > RETRY:  # an old key turned up again: it was copied
        await forget(db, [conn.id])
        await db.commit()
        return None
    return await _pair(db, conn, row.data)


@dataclass(frozen=True)
class Caller:
    conn: ConnectedAI
    user: User
    membership: Membership


async def caller(db: AsyncSession, key: str, resource: str) -> Caller | None:
    """Who is asking, from the key of an AI tool. None = not (or no longer) allowed."""
    found = await _find(db, "access", key)
    if found is None:
        return None
    row, conn = found
    if _utc(row.expires_at) <= _now() or row.data["resource"] != resource:
        return None
    who = await _owner(db, conn, row.data["tv"])
    return Caller(conn, *who) if who else None


async def note_question(db: AsyncSession, conn_id: uuid.UUID) -> None:
    today = business_today()
    conn = await db.get(ConnectedAI, conn_id)
    if conn is not None:
        conn.used_count = conn.used_count + 1 if conn.used_on == today else 1
        conn.used_on, conn.last_used_at = today, _now()
        await db.commit()


LOOKS = "connected_ai_looks"


async def note_look(db: AsyncSession, conn: ConnectedAI) -> None:
    """The AI tool read the list of what Harisree can do. Shows the owner how far a connection came."""
    key = (conn.business_id, LOOKS)
    row, now = await db.get(BusinessSetting, key), _now()
    seen = dict(row.value) if row else {}
    if str(conn.id) in seen and now - datetime.fromisoformat(seen[str(conn.id)]) < timedelta(minutes=5):
        return
    seen = dict([*((k, v) for k, v in seen.items() if k != str(conn.id)), (str(conn.id), now.isoformat())][-20:])
    if row:
        row.value = seen
    else:
        db.add(BusinessSetting(business_id=key[0], key=LOOKS, value=seen))
    try:
        await db.commit()
    except IntegrityError:  # two at the same moment
        await db.rollback()


async def unfinished(db: AsyncSession, business_id: uuid.UUID) -> dict[str, Any] | None:
    """Allow was pressed last, but the AI tool never came for its key: its return page did not work."""
    c = (await db.execute(select(ConnectedAI).where(ConnectedAI.business_id == business_id).order_by(ConnectedAI.created_at.desc()).limit(1))).scalar_one_or_none()
    if c is None or not timedelta(seconds=30) < _now() - _utc(c.created_at) < timedelta(days=7):
        return None
    used = (await db.execute(select(ConnectedAIKey.id).where(ConnectedAIKey.connected_ai_id == c.id, (ConnectedAIKey.kind != "code") | ConnectedAIKey.used_at.is_not(None)).limit(1))).first()
    return None if used else {"name": c.name, "at": _utc(c.created_at).isoformat()}


async def connected(db: AsyncSession, business_id: uuid.UUID) -> list[dict[str, Any]]:
    rows = (await db.execute(select(ConnectedAI).where(ConnectedAI.business_id == business_id, ConnectedAI.id.in_(select(ConnectedAIKey.connected_ai_id).where(ConnectedAIKey.kind == "refresh", ConnectedAIKey.expires_at > _now()))).order_by(ConnectedAI.created_at.desc()))).scalars().all()
    today = business_today()
    look = await db.get(BusinessSetting, (business_id, LOOKS))
    looks = look.value if look else {}
    return [{"id": str(c.id), "name": c.name, "connected_at": _utc(c.created_at).isoformat(), "looked_at": looks.get(str(c.id)), "last_used_at": _utc(c.last_used_at).isoformat() if c.last_used_at else None, "today": c.used_count if c.used_on == today else 0} for c in rows]
