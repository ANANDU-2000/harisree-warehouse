"""Saved assistant conversations. Each chat belongs to the user who had it; nobody else can list, read, change or delete it.

Only text and answer cards are stored. Spoken audio and anything waiting for a Confirm (purchase cards, confirm prompts) are
refused on save, because their tokens expire and must never be replayed from history."""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import require_membership
from app.models import AgentChat, Membership

router = APIRouter(prefix="/v1/businesses/{business_id}/agent/chats", tags=["agent"])

MAX_MESSAGES = 100
MAX_TEXT = 4000
MAX_BYTES = 250_000
MAX_CHATS = 50
KEEP_DAYS = 90
ROLES = {"user", "bot", "data"}


class ChatBody(BaseModel):
    title: str = Field(default="New chat", max_length=200)
    messages: list[dict[str, Any]] = Field(max_length=MAX_MESSAGES)


def _clean(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for m in messages:
        role = m.get("role")
        if role not in ROLES:
            raise HTTPException(422, f"Message type '{role}' cannot be saved to history.")
        mid = m.get("id")
        if not isinstance(mid, int):
            raise HTTPException(422, "Each message needs a numeric id.")
        if role == "data":
            tool, data = m.get("tool"), m.get("data")
            if not isinstance(tool, str) or not isinstance(data, dict):
                raise HTTPException(422, "A data card needs a tool and data.")
            out.append({"id": mid, "role": "data", "tool": tool[:64], "data": data})
        else:
            text = m.get("text")
            if not isinstance(text, str):
                raise HTTPException(422, "A message needs text.")
            out.append({"id": mid, "role": role, "text": text[:MAX_TEXT]})  # audio and anything else is dropped
    if len(json.dumps(out, default=str)) > MAX_BYTES:
        raise HTTPException(413, "This chat is too large to save.")
    return out


def _mine(business_id: uuid.UUID, m: Membership, chat_id: uuid.UUID):
    return (AgentChat.id == chat_id, AgentChat.business_id == business_id, AgentChat.user_id == m.user_id)


@router.get("")
async def list_chats(
    business_id: uuid.UUID,
    m: Annotated[Membership, Depends(require_membership)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    cutoff = datetime.now(timezone.utc) - timedelta(days=KEEP_DAYS)
    await db.execute(delete(AgentChat).where(AgentChat.business_id == business_id, AgentChat.user_id == m.user_id, AgentChat.updated_at < cutoff))
    await db.commit()
    rows = (
        await db.execute(
            select(AgentChat.id, AgentChat.title, AgentChat.updated_at, AgentChat.messages)
            .where(AgentChat.business_id == business_id, AgentChat.user_id == m.user_id)
            .order_by(AgentChat.updated_at.desc())
            .limit(MAX_CHATS)
        )
    ).all()
    return [{"id": str(r.id), "title": r.title, "updated_at": r.updated_at.isoformat(), "count": len(r.messages or [])} for r in rows]


@router.get("/{chat_id}")
async def get_chat(
    business_id: uuid.UUID,
    chat_id: uuid.UUID,
    m: Annotated[Membership, Depends(require_membership)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    row = (await db.execute(select(AgentChat).where(*_mine(business_id, m, chat_id)))).scalar_one_or_none()
    if row is None:
        raise HTTPException(404, "Chat not found.")
    return {"id": str(row.id), "title": row.title, "updated_at": row.updated_at.isoformat(), "messages": row.messages}


@router.put("/{chat_id}")
async def save_chat(
    business_id: uuid.UUID,
    chat_id: uuid.UUID,
    body: ChatBody,
    m: Annotated[Membership, Depends(require_membership)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Create or replace this chat. The id comes from the app; one that belongs to someone else is treated as not found."""
    messages = _clean(body.messages)
    title = " ".join(body.title.split())[:120] or "New chat"
    now = datetime.now(timezone.utc)
    existing = (await db.execute(select(AgentChat).where(AgentChat.id == chat_id))).scalar_one_or_none()
    if existing is not None and (existing.user_id != m.user_id or existing.business_id != business_id):
        raise HTTPException(404, "Chat not found.")
    if existing is None:
        total = (await db.execute(select(func.count()).select_from(AgentChat).where(AgentChat.business_id == business_id, AgentChat.user_id == m.user_id))).scalar_one()
        if total >= MAX_CHATS:  # drop the oldest to make room
            oldest = (await db.execute(select(AgentChat).where(AgentChat.business_id == business_id, AgentChat.user_id == m.user_id).order_by(AgentChat.updated_at.asc()).limit(total - MAX_CHATS + 1))).scalars().all()
            for o in oldest:
                await db.delete(o)
        db.add(AgentChat(id=chat_id, business_id=business_id, user_id=m.user_id, title=title, messages=messages, created_at=now, updated_at=now))
    else:
        existing.title, existing.messages, existing.updated_at = title, messages, now
    await db.commit()
    return {"id": str(chat_id), "updated_at": now.isoformat()}


@router.delete("/{chat_id}", status_code=204)
async def delete_chat(
    business_id: uuid.UUID,
    chat_id: uuid.UUID,
    m: Annotated[Membership, Depends(require_membership)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    await db.execute(delete(AgentChat).where(*_mine(business_id, m, chat_id)))
    await db.commit()
