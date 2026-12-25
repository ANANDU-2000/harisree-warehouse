"""Central in-app notification writer with dedupe and realtime invalidation."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.exc import IntegrityError

from app.models import Membership
from app.models.notification import AppNotification
from app.services import alert_rules
from app.services.push_sender import send_push_to_users
from app.services.realtime_events import publish_business_event

logger = logging.getLogger(__name__)

PRIORITY_CRITICAL = "critical"
PRIORITY_HIGH = "high"
PRIORITY_MEDIUM = "medium"
PRIORITY_INFO = "info"

CATEGORY_WAREHOUSE = "warehouse"
CATEGORY_PURCHASE = "purchase"
CATEGORY_STAFF = "staff"
CATEGORY_SYSTEM = "system"

_OWNER_ROLES = frozenset({"owner", "admin", "manager"})


def publish_notification_changed(business_id: uuid.UUID) -> None:
    publish_business_event(
        business_id,
        "notification.changed",
        {"at": datetime.now(timezone.utc).isoformat()},
    )


async def recipient_user_ids_for_business(
    db: AsyncSession,
    business_id: uuid.UUID,
    *,
    owner_only: bool = False,
    target_roles: list[str] | None = None,
) -> list[uuid.UUID]:
    q = select(Membership.user_id, Membership.role).where(
        Membership.business_id == business_id
    )
    rows = (await db.execute(q)).all()
    if target_roles:
        allowed = {r.strip().lower() for r in target_roles if r and r.strip()}
        return [uid for uid, role in rows if (role or "").lower() in allowed]
    if owner_only:
        return [uid for uid, role in rows if (role or "").lower() in _OWNER_ROLES]
    return [uid for uid, _ in rows]


async def emit_notification(
    db: AsyncSession,
    *,
    business_id: uuid.UUID,
    user_ids: list[uuid.UUID] | None = None,
    kind: str,
    title: str,
    body: str | None = None,
    priority: str = PRIORITY_MEDIUM,
    category: str = CATEGORY_SYSTEM,
    dedupe_key: str | None = None,
    action_route: str | None = None,
    triggered_by_user_id: uuid.UUID | None = None,
    related_item_id: uuid.UUID | None = None,
    related_purchase_id: uuid.UUID | None = None,
    related_supplier_id: uuid.UUID | None = None,
    payload: dict[str, Any] | None = None,
    metadata: dict[str, Any] | None = None,
    owner_only: bool = False,
    target_roles: list[str] | None = None,
    size: float | None = None,
    push: bool = True,
    say: dict[str, str] | None = None,
) -> int:
    """Insert notification rows for each target user. Returns how many were told.

    ``size`` = how big the problem is (a loss so far today). The same alert again then replaces its text, and is shown
    and sent as new only when it grew. ``push=False`` keeps it in the list without a sound on the phone. ``say`` = one
    sentence in each language, spoken by the app when it is open on the owner's screen."""
    merged_payload = dict(payload or {})
    if target_roles:
        merged_payload["target_roles"] = [r.strip().lower() for r in target_roles if r]
    if size is not None:
        merged_payload["size"] = size
    if say:
        merged_payload["say"] = say
    targets = user_ids
    if targets is None:
        targets = await recipient_user_ids_for_business(
            db,
            business_id,
            owner_only=owner_only,
            target_roles=target_roles,
        )
    if not targets:
        return 0

    inserted, fresh = 0, []
    # Batch-resolve existing dedupes once (avoid per-target N+1).
    existing_uids: set[uuid.UUID] = set()
    if dedupe_key:
        er = await db.execute(
            select(AppNotification.user_id).where(
                AppNotification.business_id == business_id,
                AppNotification.dedupe_key == dedupe_key,
                AppNotification.user_id.in_(targets),
            )
        )
        existing_uids = {row[0] for row in er.all()}
    grew: list[uuid.UUID] = []
    if size is not None and existing_uids:
        old = (await db.execute(select(AppNotification).where(AppNotification.business_id == business_id, AppNotification.dedupe_key == dedupe_key, AppNotification.user_id.in_(targets)))).scalars().all()
        for n in old:
            if size > float((n.payload or {}).get("size") or 0) + 0.0005:
                n.read_at, n.created_at = None, datetime.now(timezone.utc)
                grew.append(n.user_id)
                fresh.append(n)
            state = {k: v for k, v in (n.payload or {}).items() if k in ("held", "rang")}
            n.title, n.body, n.payload, n.action_route, n.triggered_by_user_id = title.strip()[:500], (body or "")[:4000] or None, {**merged_payload, **state} or None, action_route[:256] if action_route else None, triggered_by_user_id
        await db.flush()
    for uid in targets:
        if dedupe_key and uid in existing_uids:
            continue
        try:
            async with db.begin_nested():
                row = AppNotification(
                    id=uuid.uuid4(),
                    business_id=business_id,
                    user_id=uid,
                    kind=kind.strip()[:64],
                    title=title.strip()[:500],
                    body=(body or "")[:4000] if body else None,
                    priority=priority[:16],
                    category=category[:32],
                    action_route=action_route[:256] if action_route else None,
                    triggered_by_user_id=triggered_by_user_id,
                    related_item_id=related_item_id,
                    related_purchase_id=related_purchase_id,
                    related_supplier_id=related_supplier_id,
                    payload=merged_payload if merged_payload else None,
                    alert_metadata=metadata,
                    dedupe_key=dedupe_key[:220] if dedupe_key else None,
                )
                db.add(row)
                await db.flush()
                inserted += 1
                fresh.append(row)
        except IntegrityError:
            logger.warning(
                "notification skipped due to integrity race | business_id=%s user_id=%s dedupe=%s",
                business_id,
                uid,
                dedupe_key,
            )
            continue

    if inserted or grew:
        try:
            if push:
                async with db.begin_nested():
                    ring = await alert_rules.who_rings(db, business_id, fresh)
                if ring:
                    await send_push_to_users(db, business_id=business_id, user_ids=ring, title=title, body=body, url=action_route)
        except Exception as e:  # push is best effort and must never fail the business action
            logger.warning("web push failed: %s", e)
        try:
            publish_notification_changed(business_id)
        except Exception as e:
            logger.warning("publish_notification_changed failed: %s", e)
    return inserted + len(grew)


async def tell_leads(db: AsyncSession, *, business_id: uuid.UUID, body: str, money: str = "", not_to: uuid.UUID | None = None, only_owner: bool = False, **alert: Any) -> int:
    """An alert for the owner, admin and managers. ``money`` is added for the owner only; staff never get it. ``not_to`` = who did it."""
    rows = (await db.execute(select(Membership.user_id, Membership.role).where(Membership.business_id == business_id))).all()
    owners = [u for u, r in rows if (r or "").lower() == "owner" and u != not_to]
    others = [] if only_owner else [u for u, r in rows if (r or "").lower() in ("admin", "manager") and u != not_to]
    n = await emit_notification(db, business_id=business_id, user_ids=owners, body=f"{body} {money}".strip(), **alert)
    return n + await emit_notification(db, business_id=business_id, user_ids=others, body=body, **alert)
