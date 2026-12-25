"""Web Push delivery (best effort). The server makes its own alert keys the first time, so nobody edits files; keys in the environment come first."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import uuid

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models.push_subscription import PushSubscription

logger = logging.getLogger(__name__)
_GONE = {404, 410}


def push_enabled() -> bool:
    s = get_settings()
    return bool(s.vapid_private_key and s.vapid_public_key)


async def alert_keys(db: AsyncSession, business_id: uuid.UUID) -> tuple[str, str] | None:
    """(private, public) of this shop. In tests nothing is made, so no test ever calls a push service."""
    from cryptography.hazmat.primitives import serialization as ser
    from cryptography.hazmat.primitives.asymmetric import ec
    from sqlalchemy.exc import IntegrityError

    from app.models.owner_ops import ProviderCredential
    from app.services.provider_credentials import encrypt_secret, resolve_key

    s = get_settings()
    if push_enabled():
        return s.vapid_private_key, s.vapid_public_key
    for _ in range(2):
        kept = await resolve_key(db, business_id, "push_keys", None)
        if kept:
            private, _dot, public = kept.partition(".")
            return private, public
        if s.app_env == "test":
            return None
        k = ec.generate_private_key(ec.SECP256R1())
        b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()  # noqa: E731
        private = b64(k.private_numbers().private_value.to_bytes(32, "big"))
        public = b64(k.public_key().public_bytes(ser.Encoding.X962, ser.PublicFormat.UncompressedPoint))
        db.add(ProviderCredential(id=uuid.uuid5(business_id, "push_keys"), business_id=business_id, credential_type="push_keys", encrypted_value=encrypt_secret(f"{private}.{public}"), last_4_chars=public[-4:]))
        try:
            await db.commit()
        except IntegrityError:  # two phones asked at the same moment
            await db.rollback()
    return None


def _send_one(sub: dict[str, str], payload: str) -> int | None:
    """Blocking send. Returns the HTTP status when the push service rejected it, else None."""
    from pywebpush import WebPushException, webpush

    s = get_settings()
    try:
        webpush(
            subscription_info={"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}},
            data=payload,
            vapid_private_key=sub.get("key") or s.vapid_private_key,
            vapid_claims={"sub": s.vapid_subject},
            ttl=3600,
            timeout=5,
        )
        return None
    except WebPushException as e:
        status = getattr(getattr(e, "response", None), "status_code", None)
        logger.info("web push failed | status=%s", status)
        return status or 0
    except Exception as e:  # network, bad key material
        logger.warning("web push error: %s", e)
        return 0


async def send_push_to_users(
    db: AsyncSession, *, business_id: uuid.UUID, user_ids: list[uuid.UUID], title: str, body: str | None, url: str | None
) -> int:
    """Push to every device of the given users; prunes endpoints the push service reports gone. Returns delivered count."""
    if not user_ids:
        return 0
    rows = (
        await db.execute(
            select(PushSubscription).where(PushSubscription.business_id == business_id, PushSubscription.user_id.in_(user_ids))
        )
    ).scalars().all()
    if not rows:
        return 0
    keys = await alert_keys(db, business_id)
    if keys is None:
        return 0
    payload = json.dumps({"title": title[:120], "body": (body or "")[:240], "url": url or "/notifications"})
    subs = [{"id": str(r.id), "endpoint": r.endpoint, "p256dh": r.p256dh, "auth": r.auth, "key": keys[0]} for r in rows]
    results = await asyncio.gather(*(asyncio.to_thread(_send_one, s, payload) for s in subs))
    gone = [uuid.UUID(s["id"]) for s, st in zip(subs, results) if st in _GONE]
    if gone:
        await db.execute(delete(PushSubscription).where(PushSubscription.id.in_(gone)))
    return sum(1 for st in results if st is None)
