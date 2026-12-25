"""Questions the assistant could not answer from the data: the owner sees what is missing. The latest 50, never who asked."""
from __future__ import annotations

import logging
import re
import uuid
from datetime import datetime, timezone
from typing import Any

from app.models.learning import BusinessSetting

logger = logging.getLogger(__name__)
KEY = "unanswered"
KEEP = 50


def _clean(q: str) -> str:
    q = re.sub(r"\S+@\S+", "", re.sub(r"\+?\d(?:[ -]?\d){7,}", "", q or ""))
    return re.sub(r"\s+", " ", q).strip()[:200]


async def note(db: Any, business_id: uuid.UUID, question: str, why: str) -> None:
    """Never breaks an answer: a fault here is only logged."""
    q = _clean(question)
    if len(q) < 4:
        return
    try:
        row = await db.get(BusinessSetting, (business_id, KEY), with_for_update=True, populate_existing=True)
        rows = list((row.value if row else {}).get("rows") or [])
        old = next((r for r in rows if r["q"].lower() == q.lower()), None)
        rows = [r for r in rows if r is not old]
        new = {"id": old["id"] if old else uuid.uuid4().hex[:12], "q": q, "why": why, "at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "times": (old["times"] if old else 0) + 1}
        value = {"rows": [new, *rows][:KEEP]}
        if row:
            row.value = value
        else:
            db.add(BusinessSetting(business_id=business_id, key=KEY, value=value))
        await db.commit()
    except Exception:  # noqa: BLE001
        await db.rollback()
        logger.warning("an unanswered question could not be kept", exc_info=True)


async def rows(db: Any, business_id: uuid.UUID) -> list[dict[str, Any]]:
    row = await db.get(BusinessSetting, (business_id, KEY))
    return list((row.value if row else {}).get("rows") or [])


async def remove(db: Any, business_id: uuid.UUID, ident: str | None) -> None:
    """One line, or all of them."""
    row = await db.get(BusinessSetting, (business_id, KEY), with_for_update=True, populate_existing=True)
    if row:
        row.value = {"rows": [r for r in row.value.get("rows") or [] if ident and r["id"] != ident]}
        await db.commit()
