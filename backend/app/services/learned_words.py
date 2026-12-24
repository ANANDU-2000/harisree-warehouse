"""Words that mean an item: common Malayalam names, plus what people type before opening an item."""
from __future__ import annotations

import logging
import re
import uuid
from typing import Any

from sqlalchemy import select

from app.models import CatalogItem
from app.models.contacts import Broker, Supplier
from app.models.learning import BusinessSetting, LearnedWord
from app.services.agent_purchase_card import MALAYALAM_ITEMS

logger = logging.getLogger(__name__)
ENOUGH = 2
PEOPLE = "people_words"  # kept as one shop setting: {supplier: {word: {id: times}}, broker: {...}}
MAX_PEOPLE_WORDS = 300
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


async def _people(db: Any, business_id: uuid.UUID, lock: bool = False) -> BusinessSetting | None:
    return await db.get(BusinessSetting, (business_id, PEOPLE), with_for_update=lock or None, populate_existing=lock)


async def meant(db: Any, business_id: uuid.UUID, what: str, said: str) -> list[uuid.UUID]:
    """What people taught the app this word means. Counts after two times."""
    if what == "item":
        return await items_for(db, business_id, said)
    row = await _people(db, business_id)
    known = ((row.value if row else {}).get(what) or {}).get(clean(said)) or {}
    return [uuid.UUID(i) for i, n in known.items() if n >= ENOUGH]


async def learn_person(db: Any, business_id: uuid.UUID, what: str, word: str, ident: uuid.UUID) -> None:
    w = clean(word)
    if what not in ("supplier", "broker") or len(w) < 3 or w.isdigit():
        return
    row = await _people(db, business_id, lock=True)
    value = {k: {a: dict(b) for a, b in v.items()} for k, v in (row.value if row else {}).items()}
    words = value.setdefault(what, {})
    if w not in words and len(words) >= MAX_PEOPLE_WORDS:
        return
    ids = words.setdefault(w, {})
    ids[str(ident)] = int(ids.get(str(ident), 0)) + 1
    if row:
        row.value = value
    else:
        db.add(BusinessSetting(business_id=business_id, key=PEOPLE, value=value))
    await db.commit()


async def from_purchase(db: Any, business_id: uuid.UUID, pairs: list[dict[str, str]] | None) -> None:
    """The words that were not understood on a form, with what was picked for them. The bill is saved already: a fault here is only logged."""
    for p in pairs or []:
        try:
            if p["what"] == "item":
                await learn(db, business_id, p["word"], uuid.UUID(p["id"]))
            else:
                await learn_person(db, business_id, p["what"], p["word"], uuid.UUID(p["id"]))
        except Exception:  # noqa: BLE001
            await db.rollback()
            logger.warning("a word could not be learned", exc_info=True)


def _pid(what: str, word: str, ident: str) -> uuid.UUID:
    return uuid.uuid5(uuid.NAMESPACE_OID, f"{what}|{word}|{ident}")


async def forget_person(db: Any, business_id: uuid.UUID, word_id: uuid.UUID) -> bool:
    row = await _people(db, business_id, lock=True)
    value = {k: {a: {i: n for i, n in b.items() if _pid(k, a, i) != word_id} for a, b in v.items()} for k, v in (row.value if row else {}).items()}
    if row is None or value == row.value:
        return False
    row.value = {k: {a: b for a, b in v.items() if b} for k, v in value.items()}
    await db.commit()
    return True


async def _people_words(db: Any, business_id: uuid.UUID) -> list[dict[str, Any]]:
    row, out = await _people(db, business_id), []
    for what, model in (("supplier", Supplier), ("broker", Broker)):
        words = (row.value if row else {}).get(what) or {}
        ids = {uuid.UUID(i) for b in words.values() for i in b}
        names = {str(i): n for i, n in (await db.execute(select(model.id, model.name).where(model.business_id == business_id, model.id.in_(ids)))).all()} if ids else {}
        out += [{"id": str(_pid(what, w, i)), "word": w, "item": names[i], "on": n >= ENOUGH} for w, b in words.items() for i, n in b.items() if i in names]
    return out


async def all_words(db: Any, business_id: uuid.UUID) -> list[dict[str, Any]]:
    q = select(LearnedWord.id, LearnedWord.word, LearnedWord.times, CatalogItem.name).join(CatalogItem, CatalogItem.id == LearnedWord.item_id).where(LearnedWord.business_id == business_id, CatalogItem.deleted_at.is_(None)).order_by(LearnedWord.updated_at.desc()).limit(200)
    return await _people_words(db, business_id) + [{"id": str(i), "word": w, "item": n, "on": t >= ENOUGH} for i, w, t, n in (await db.execute(q)).all()]
