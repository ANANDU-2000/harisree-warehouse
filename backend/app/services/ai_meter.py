"""Counts what each AI call used, by the provider's own token counts, and writes it down for the person who asked.

``count`` is called where an answer arrives. Whoever started the work opens a meter around it; without one nothing is counted.
"""
from __future__ import annotations

import logging
import uuid
from collections.abc import AsyncIterator, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import date
from typing import Any

from app.services.business_time import business_today

logger = logging.getLogger(__name__)

QUESTION = "question"
_meter: ContextVar[list[tuple[str, int, int]] | None] = ContextVar("ai_meter", default=None)


def count(model: str, reply: dict[str, Any]) -> None:
    """``reply``: the provider's whole answer, Google's or an OpenAI-style one."""
    m = _meter.get()
    if m is None:
        return
    g, o = reply.get("usageMetadata") or {}, reply.get("usage") or {}
    m.append((model, int(g.get("promptTokenCount") or o.get("prompt_tokens") or 0), int(g.get("candidatesTokenCount") or o.get("completion_tokens") or 0) + int(g.get("thoughtsTokenCount") or 0)))


@contextmanager
def meter() -> Iterator[list[tuple[str, int, int]]]:
    token = _meter.set(got := [])
    try:
        yield got
    finally:
        _meter.reset(token)


def dollars(model: str, today: date) -> tuple[float, float]:
    """(in, out) for a million tokens. Our estimate; the provider's bill is the real figure."""
    if "tts" in model:
        return 1.0, 20.0
    if "lite" in model:
        return 0.30, 2.50
    if "gemini" in model:
        return (1.50, 7.50) if today >= date(2027, 1, 1) else (0.75, 3.75)  # Google doubles it on 1 January 2027
    return 0.15, 0.60


def paise(used: list[tuple[str, int, int]], today: date | None = None) -> int:
    """At about 90 rupees a dollar."""
    total = 0.0
    for model, tin, tout in used:
        a, b = dollars(model, today or business_today())
        total += (tin * a + tout * b) * 9000 / 1_000_000
    return max(1, round(total)) if used else 0


async def note(business_id: Any, user_id: Any, feature: str, used: list[tuple[str, int, int]]) -> None:
    """In its own session: the answer is already on the screen, and must not fail because of this."""
    if not used:
        return
    from app.database import async_session_factory
    from app.models.owner_ops import AiUsageLog

    try:
        async with async_session_factory() as db:
            db.add(AiUsageLog(
                business_id=uuid.UUID(str(business_id)), feature=feature, endpoint=f"{feature}:{user_id}", provider="gemini" if "gemini" in used[0][0] else "other", model=used[0][0][:128],
                tokens_in=sum(u[1] for u in used), tokens_out=sum(u[2] for u in used), cost_estimate_paise=paise(used),
            ))
            await db.commit()
    except Exception as e:  # noqa: BLE001
        logger.warning("ai use not written: %s", type(e).__name__)


async def metered(events: AsyncIterator[Any], business_id: Any, user_id: Any, feature: str = QUESTION) -> AsyncIterator[Any]:
    """A streamed answer, with what it used written down at the end, also when the person left halfway."""
    _meter.set(got := [])
    try:
        async for ev in events:
            yield ev
    finally:
        _meter.set(None)
        await note(business_id, user_id, feature, got)
