"""Web Push delivery (best effort). Does nothing unless VAPID keys are configured in the environment."""

from __future__ import annotations

import asyncio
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


def _send_one(sub: dict[str, str], payload: str) -> int | None:
    """Blocking send. Returns the HTTP status when the push service rejected it, else None."""
    from pywebpush import WebPushException, webpush

    s = get_settings()
    try:
        webpush(
            subscription_info={"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}},
            data=payload,
            vapid_private_key=s.vapid_private_key,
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
    if not push_enabled() or not user_ids:
        return 0
    rows = (
        await db.execute(
            select(PushSubscription).where(PushSubscription.business_id == business_id, PushSubscription.user_id.in_(user_ids))
        )
    ).scalars().all()
    if not rows:
        return 0
    payload = json.dumps({"title": title[:120], "body": (body or "")[:240], "url": url or "/notifications"})
    subs = [{"id": str(r.id), "endpoint": r.endpoint, "p256dh": r.p256dh, "auth": r.auth} for r in rows]
    results = await asyncio.gather(*(asyncio.to_thread(_send_one, s, payload) for s in subs))
    gone = [uuid.UUID(s["id"]) for s, st in zip(subs, results) if st in _GONE]
    if gone:
        await db.execute(delete(PushSubscription).where(PushSubscription.id.in_(gone)))
    return sum(1 for st in results if st is None)
