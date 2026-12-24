"""Words that mean an item: common Malayalam names, plus what people type before opening an item."""
from __future__ import annotations

import re
import uuid
from typing import Any

from sqlalchemy import select

from app.models import CatalogItem
from app.models.learning import LearnedWord
from app.services.agent_purchase_card import MALAYALAM_ITEMS

ENOUGH = 2
# Malayalam names typed in English letters.
SPOKEN: dict[str, tuple[str, ...]] = {
    "ari": ("rice",), "panchasara": ("sugar",), "pancasara": ("sugar",), "chakkara": ("jaggery", "sugar"), "sharkara": ("jaggery",), "sarkkara": ("jaggery",), "godhambu": ("wheat", "atta"), "gothambu": ("wheat", "atta"),
    "parippu": ("dal",), "uzhunnu": ("urad",), "kadala": ("gram", "chana"), "cherupayar": ("green gram", "moong"), "payar": ("gram", "moong"), "vanpayar": ("cowpea",), "enna": ("oil",), "velichenna": ("coconut oil",),
    "uppu": ("salt",), "mulaku": ("chilli",), "mulagu": ("chilli",), "malli": ("coriander",), "manjal": ("turmeric",), "theyila": ("tea",), "chayapodi": ("tea",), "kaduku": ("mustard",), "jeerakam": ("cumin", "jeera"), "kurumulaku": ("pepper",), "avil": ("aval",),
    "suger": ("sugar",), "shugar": ("sugar",), "sugr": ("sugar",),
}


def clean(text: Any) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s\u0D00-\u0D7F\u200c\u200d]", " ", str(text or "").lower())).strip()[:80]


def meanings(query: str) -> list[str]:
    """The query itself first, then the same with Malayalam words changed to catalog words."""
    q = query.strip().lower()
    out, words = [q], clean(q).split()
    options = [SPOKEN.get(w) or ((MALAYALAM_ITEMS[w],) if w in MALAYALAM_ITEMS else (w,)) for w in words]
    for i in range(max((len(o) for o in options), default=0)):
        t = " ".join(o[min(i, len(o) - 1)] for o in options)
        if t and t not in out:
            out.append(t)
    return [t for t in out if t]


async def items_for(db: Any, business_id: uuid.UUID, query: str) -> list[uuid.UUID]:
    q = select(LearnedWord.item_id).where(LearnedWord.business_id == business_id, LearnedWord.word == clean(query), LearnedWord.times >= ENOUGH).order_by(LearnedWord.times.desc()).limit(5)
    return list((await db.execute(q)).scalars().all())


async def learn(db: Any, business_id: uuid.UUID, word: str, item_id: uuid.UUID) -> int:
    """Count one more time. Returns 0 when there is nothing to learn (too short, or the name already has it)."""
    w = clean(word)
    item = (await db.execute(select(CatalogItem).where(CatalogItem.id == item_id, CatalogItem.business_id == business_id, CatalogItem.deleted_at.is_(None)))).scalar_one_or_none()
    if item is None or len(w) < 3 or w.isdigit() or w in clean(item.name):
        return 0
    row = (await db.execute(select(LearnedWord).where(LearnedWord.business_id == business_id, LearnedWord.word == w, LearnedWord.item_id == item_id))).scalar_one_or_none()
    if row is None:
        row = LearnedWord(business_id=business_id, word=w, item_id=item_id, times=1)
        db.add(row)
    else:
        row.times += 1
    await db.commit()
    return row.times


async def all_words(db: Any, business_id: uuid.UUID) -> list[dict[str, Any]]:
    q = select(LearnedWord.id, LearnedWord.word, LearnedWord.times, CatalogItem.name).join(CatalogItem, CatalogItem.id == LearnedWord.item_id).where(LearnedWord.business_id == business_id, CatalogItem.deleted_at.is_(None)).order_by(LearnedWord.updated_at.desc()).limit(200)
    return [{"id": str(i), "word": w, "item": n, "on": t >= ENOUGH} for i, w, t, n in (await db.execute(q)).all()]
