"""App health: the app tells its faults, only the owner sees them."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import require_membership, require_owner_membership
from app.middleware.rate_limit import SlidingWindowLimiter
from app.models import Membership
from app.models.app_error import AppError
from app.services import app_health as H

router = APIRouter(prefix="/v1/businesses/{business_id}/app-health", tags=["app-health"])
Db = Annotated[AsyncSession, Depends(get_db)]
Member = Annotated[Membership, Depends(require_membership)]
Owner = Annotated[Membership, Depends(require_owner_membership)]
_TOLD = SlidingWindowLimiter(max_requests=20, window_seconds=3600.0)  # a page that fails in a loop must not fill the list


class FaultIn(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    stack: str = Field(default="", max_length=8000)
    page: str = Field(default="", max_length=500)
    version: str = Field(default="", max_length=40, pattern=r"^[\w.-]*$")


@router.post("", status_code=204)
async def tell(business_id: uuid.UUID, body: FaultIn, m: Member, db: Db) -> None:
    if not _TOLD.allow(str(m.user_id)):
        return
    await H.record(db, kind="app", message=H.plain(body.message), page=H.page_of(body.page) if body.page else None, detail=H.places(body.stack) or None,
                   version=body.version or None, role=m.role, business_id=business_id)


@router.get("")
async def read(business_id: uuid.UUID, _m: Owner, db: Db) -> dict[str, Any]:
    await H.keep_faults(db)
    return await H.view(db, business_id)


@router.post("/{error_id}/fixed", status_code=204)
async def fixed(business_id: uuid.UUID, error_id: uuid.UUID, _m: Owner, db: Db) -> None:
    r = await db.execute(update(AppError).where(AppError.id == error_id, (AppError.business_id == business_id) | (AppError.business_id.is_(None))).values(fixed_at=datetime.now(timezone.utc)))
    if not r.rowcount:
        raise HTTPException(404, "Not found")
    await db.commit()
