"""Settings, AI: keys and models of the shop. The owner only."""
from __future__ import annotations

import uuid
from collections.abc import Awaitable
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import get_current_user, require_membership
from app.models import Membership, User
from app.models.admin_audit_log import AdminAuditLog
from app.services import ai_setup as A

router = APIRouter(prefix="/v1/businesses/{business_id}/ai-setup", tags=["ai-setup"])
Db = Annotated[AsyncSession, Depends(get_db)]
Me = Annotated[User, Depends(get_current_user)]
Company = Literal["gemini", "groq", "openrouter"]


def _owner(m: Annotated[Membership, Depends(require_membership)]) -> Membership:
    if (m.role or "").lower() != "owner":
        raise HTTPException(403, "Only the owner can see and change this.")
    return m


Owner = Annotated[Membership, Depends(_owner)]


async def _said(work: Awaitable[Any]) -> Any:
    try:
        return await work
    except A.Refused as e:
        raise HTTPException(422, {"code": "ai_setup", "message": str(e)}) from None


async def _log(db: AsyncSession, business_id: uuid.UUID, user: User, what: str, about: str) -> None:
    db.add(AdminAuditLog(actor=str(user.id), action=what, resource_type="ai_setup", resource_id=about, details={"business_id": str(business_id)}, note="value never logged"))
    await db.commit()


class KeyIn(BaseModel):
    value: str = Field(min_length=1, max_length=500)


@router.get("")
async def read(business_id: uuid.UUID, _m: Owner, db: Db) -> dict[str, Any]:
    return await A.view(db, business_id)


@router.put("/keys/{name}")
async def save_key(business_id: uuid.UUID, name: Company, body: KeyIn, _m: Owner, user: Me, db: Db) -> dict[str, Any]:
    await _said(A.save_key(db, business_id, name, body.value, user.id))
    await _log(db, business_id, user, "ai_key_saved", name)
    return await A.view(db, business_id)


@router.delete("/keys/{name}")
async def forget_key(business_id: uuid.UUID, name: Company, _m: Owner, user: Me, db: Db) -> dict[str, Any]:
    await A.forget_key(db, business_id, name)
    await _log(db, business_id, user, "ai_key_removed", name)
    return await A.view(db, business_id)


@router.put("/models")
async def save_models(business_id: uuid.UUID, body: dict[str, str], _m: Owner, user: Me, db: Db) -> dict[str, Any]:
    await _said(A.save_models(db, business_id, body))
    await _log(db, business_id, user, "ai_models_saved", ",".join(sorted(body))[:100])
    return await A.view(db, business_id)


@router.post("/test")
async def test(business_id: uuid.UUID, _m: Owner, db: Db) -> list[dict[str, Any]]:
    return await _said(A.test(db, business_id))
