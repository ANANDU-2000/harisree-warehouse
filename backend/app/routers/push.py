import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import get_current_user
from app.models import Membership, User
from app.models.push_subscription import PushSubscription
from app.services.push_sender import alert_keys

router = APIRouter(prefix="/v1/push", tags=["push"])


class PushKeys(BaseModel):
    p256dh: str = Field(min_length=1, max_length=256)
    auth: str = Field(min_length=1, max_length=128)


class PushSubscribeIn(BaseModel):
    business_id: uuid.UUID
    endpoint: str = Field(min_length=10, max_length=2000)
    keys: PushKeys


class PushUnsubscribeIn(BaseModel):
    endpoint: str = Field(min_length=10, max_length=2000)


@router.get("/public-key")
async def public_key(user: Annotated[User, Depends(get_current_user)], db: Annotated[AsyncSession, Depends(get_db)], business_id: uuid.UUID | None = None) -> dict[str, str | None]:
    """The public alert key of the shop, for the browser. The server makes it the first time."""
    mine = (await db.execute(select(Membership.business_id).where(Membership.user_id == user.id, *([Membership.business_id == business_id] if business_id else [])).limit(1))).scalar_one_or_none()
    keys = await alert_keys(db, mine) if mine else None
    return {"public_key": keys[1] if keys else None}


@router.post("/subscribe", status_code=status.HTTP_204_NO_CONTENT)
async def subscribe(
    body: PushSubscribeIn,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> None:
    member = (
        await db.execute(select(Membership.id).where(Membership.user_id == user.id, Membership.business_id == body.business_id))
    ).first()
    if member is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Not a member of this business")
    existing = (await db.execute(select(PushSubscription).where(PushSubscription.endpoint == body.endpoint))).scalar_one_or_none()
    if existing is not None:  # same browser re-subscribing (possibly another user on a shared device)
        existing.user_id, existing.business_id = user.id, body.business_id
        existing.p256dh, existing.auth = body.keys.p256dh, body.keys.auth
    else:
        db.add(PushSubscription(user_id=user.id, business_id=body.business_id, endpoint=body.endpoint, p256dh=body.keys.p256dh, auth=body.keys.auth))
    await db.commit()


@router.delete("/subscribe", status_code=status.HTTP_204_NO_CONTENT)
async def unsubscribe(
    body: PushUnsubscribeIn,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> None:
    await db.execute(delete(PushSubscription).where(PushSubscription.endpoint == body.endpoint, PushSubscription.user_id == user.id))
    await db.commit()
