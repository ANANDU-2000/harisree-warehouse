"""What the app learned from the bills, words that mean an item, and AI use. Staff never get a price here."""
from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import get_current_user, require_membership
from app.models import Membership, User
from app.models.learning import LearnedWord
from app.services import ai_limits, buying_memory, learned_words
from app.services.staff_view import should_redact_financials

router = APIRouter(prefix="/v1/businesses/{business_id}", tags=["learning"])
Member = Annotated[Membership, Depends(require_membership)]
Db = Annotated[AsyncSession, Depends(get_db)]


def _boss(m: Membership) -> bool:
    return (m.role or "").lower() in ("owner", "admin")


def _only_boss(m: Membership) -> None:
    if not _boss(m):
        raise HTTPException(403, "Only the owner or an admin can change this.")


@router.get("/catalog-items/{item_id}/buying-memory")
async def item_memory(business_id: uuid.UUID, item_id: uuid.UUID, m: Member, db: Db, supplier_id: uuid.UUID | None = None, broker_id: uuid.UUID | None = None) -> dict[str, Any]:
    return await buying_memory.item_memory(db, business_id, item_id, supplier_id=supplier_id, broker_id=broker_id, money=not should_redact_financials(m.role))


@router.get("/learning/types/{type_id}")
async def type_memory(business_id: uuid.UUID, type_id: uuid.UUID, m: Member, db: Db) -> dict[str, Any]:
    return await buying_memory.group_memory(db, business_id, type_id)


@router.get("/learning/suppliers/{supplier_id}/items")
async def supplier_items(business_id: uuid.UUID, supplier_id: uuid.UUID, m: Member, db: Db) -> list[dict[str, Any]]:
    out = await buying_memory.usual_items(db, business_id, suppliers=[supplier_id], money=not should_redact_financials(m.role), limit=12)
    return out.get(str(supplier_id), [])


@router.get("/learning")
async def learned(business_id: uuid.UUID, m: Member, db: Db) -> dict[str, Any]:
    out = await buying_memory.report(db, business_id)
    if should_redact_financials(m.role):
        out["score"].pop("price", None)
    return {**out, "words": await learned_words.all_words(db, business_id), "can_edit": _boss(m)}


class WordIn(BaseModel):
    word: str = Field(min_length=1, max_length=200)
    item_id: uuid.UUID


@router.post("/learning/words")
async def add_word(business_id: uuid.UUID, body: WordIn, m: Member, db: Db) -> dict[str, int]:
    return {"times": await learned_words.learn(db, business_id, body.word, body.item_id)}


@router.delete("/learning/words/{word_id}", status_code=204)
async def remove_word(business_id: uuid.UUID, word_id: uuid.UUID, m: Member, db: Db) -> Response:
    _only_boss(m)
    await db.execute(delete(LearnedWord).where(LearnedWord.id == word_id, LearnedWord.business_id == business_id))
    await db.commit()
    return Response(status_code=204)


class LimitsIn(BaseModel):
    minutes_per_day: int = Field(ge=0, le=240)
    rupees_per_month: int = Field(ge=0, le=200_000)


@router.get("/ai-usage")
async def ai_usage(business_id: uuid.UUID, m: Member, user: Annotated[User, Depends(get_current_user)], db: Db) -> dict[str, Any]:
    return {**await ai_limits.usage(db, business_id, user.id, everyone=_boss(m)), "can_edit": _boss(m)}


@router.put("/ai-usage/limits")
async def set_ai_limits(business_id: uuid.UUID, body: LimitsIn, m: Member, db: Db) -> dict[str, int]:
    _only_boss(m)
    await ai_limits.set_limits(db, business_id, body.model_dump())
    return await ai_limits.limits(db, business_id)
