"""The shop's own AI keys and models, set by the owner in Settings. What is not set there comes from the server's environment.

A key is checked with its company before it is kept, kept encrypted, and never sent back: only its last four letters are.
"""
from __future__ import annotations

import asyncio
import hashlib
import re
import time
import uuid
from typing import Any

import httpx
from sqlalchemy import delete, select

from app.config import Settings, get_settings
from app.models.learning import BusinessSetting
from app.models.owner_ops import ProviderCredential
from app.services import live_voice, voice_turn
from app.services import provider_credentials as pc

MODELS = "ai_models"
GOOGLE = "https://generativelanguage.googleapis.com/v1beta"
# company -> (name in the settings, how a key is checked)
KEYS = {"gemini": "google_ai_api_key", "groq": "groq_api_key", "openrouter": "openrouter_api_key"}
CHECK = {"gemini": f"{GOOGLE}/models?pageSize=1", "groq": "https://api.groq.com/openai/v1/models", "openrouter": "https://openrouter.ai/api/v1/key"}
# part -> name in the settings
PARTS = {"live": "live_voice_model", "answers": "gemini_model", "photo": "photo_model", "voice": "live_voice_name"}
VOICES = ("Aoede", "Kore", "Leda", "Zephyr", "Puck", "Charon", "Fenrir", "Orus")
_lists: dict[str, tuple[float, list[dict[str, Any]]]] = {}


class Refused(Exception):
    """In words for the owner."""


async def _saved(db: Any, business_id: uuid.UUID) -> dict[str, str]:
    row = await db.get(BusinessSetting, (business_id, MODELS)) if db is not None else None
    return {k: v for k, v in (row.value if row else {}).items() if v}


async def settings_for(db: Any, business_id: uuid.UUID) -> Settings:
    """The server's settings with this shop's own models in them."""
    cfg, own = get_settings(), await _saved(db, business_id)
    own = {PARTS[k]: v for k, v in own.items() if k in PARTS}
    return cfg.model_copy(update=own) if own else cfg


async def speech_model(db: Any, business_id: uuid.UUID) -> str | None:
    return (await _saved(db, business_id)).get("speech")


def _why(status: int) -> str:
    if status in (400, 401, 403):
        return "The key was refused."
    if status == 404:
        return "This model is not available for the key."
    if status in (402, 429):
        return "The limit of the key is used up. Check the billing of the account."
    return "The AI company does not answer now."


def _auth(name: str, key: str) -> dict[str, str]:
    return {"x-goog-api-key": key} if name == "gemini" else {"Authorization": f"Bearer {key}"}


async def save_key(db: Any, business_id: uuid.UUID, name: str, value: str, user_id: uuid.UUID) -> None:
    key = value.strip()
    if not re.fullmatch(r"[\x21-\x7e]{16,400}", key):
        raise Refused("This does not look like a key. Copy the whole key, without spaces.")
    try:
        async with httpx.AsyncClient(timeout=12.0) as c:
            r = await c.get(CHECK[name], headers=_auth(name, key))
    except httpx.HTTPError:
        raise Refused("The key could not be checked now, so it was not saved. Try again in a minute.") from None
    if r.status_code != 200:
        raise Refused(f"{_why(r.status_code)} It was not saved.")
    await pc.upsert_credential(db, business_id=business_id, credential_type=f"{name}_key", value=key, updated_by=user_id)
    voice_turn._DOWN.clear()  # a company skipped because of the old key is tried again at once


async def forget_key(db: Any, business_id: uuid.UUID, name: str) -> None:
    await db.execute(delete(ProviderCredential).where(ProviderCredential.business_id == business_id, ProviderCredential.credential_type == f"{name}_key"))
    await db.commit()


async def _models(key: str | None) -> list[dict[str, Any]]:
    """What Google offers for this key, kept for ten minutes."""
    if not key:
        return []
    mark = hashlib.sha256(key.encode()).hexdigest()
    at, got = _lists.get(mark, (0.0, []))
    if got and time.monotonic() - at < 600:
        return got
    try:
        async with httpx.AsyncClient(timeout=8.0) as c:
            r = await c.get(f"{GOOGLE}/models?pageSize=1000", headers=_auth("gemini", key))
        got = r.json().get("models") or [] if r.status_code == 200 else []
    except (httpx.HTTPError, ValueError):
        got = []
    if got:
        _lists.clear()
        _lists[mark] = (time.monotonic(), got)
    return got


def _offer(models: list[dict[str, Any]], part: str) -> list[str]:
    """Only models made for the job, and of the kinds our cost estimate knows, or the monthly limit would not hold."""
    out = []
    for m in models:
        n, does = str(m.get("name") or "").removeprefix("models/"), m.get("supportedGenerationMethods") or []
        words = set(n.split("-"))
        if words & {"pro", "transcribe", "robotics", "translate", "thinking", "image", "embedding", "omni"} or not n.startswith("gemini-"):
            continue
        if part == "live":
            fits = "bidiGenerateContent" in does and "live" in words
        elif part == "speech":
            fits = "generateContent" in does and "tts" in words
        else:
            fits = "generateContent" in does and "flash" in words and not words & {"tts", "live", "audio"}
        if fits:
            out.append(n)
    return sorted(out, reverse=True)


async def _keys(db: Any, business_id: uuid.UUID) -> dict[str, str | None]:
    cfg = get_settings()
    return {n: await pc.resolve_key(db, business_id, f"{n}_key", getattr(cfg, field)) for n, field in KEYS.items()}


def _defaults() -> dict[str, str]:
    cfg = get_settings()
    return {**{k: getattr(cfg, f) for k, f in PARTS.items()}, "speech": voice_turn.gemini_tts_models()[0]}


async def view(db: Any, business_id: uuid.UUID) -> dict[str, Any]:
    rows = {r.credential_type: r for r in (await db.execute(select(ProviderCredential).where(ProviderCredential.business_id == business_id))).scalars()}
    keys, cfg = await _keys(db, business_id), get_settings()
    out = []
    for n, field in KEYS.items():
        row, now = rows.get(f"{n}_key"), keys[n]
        here = bool(row and now and now[-4:] == row.last_4_chars)
        out.append({"name": n, "set": "here" if row and here else "server" if now else None, "last4": row.last_4_chars if row and here else None, "at": row.updated_at.isoformat() if row and here else None})
    models, own, usual = await _models(keys["gemini"]), await _saved(db, business_id), _defaults()
    parts = []
    for p, d in usual.items():
        now = own.get(p) or d
        choices = list(VOICES) if p == "voice" else _offer(models, p)
        parts.append({"part": p, "now": now, "usual": d, "choices": list(dict.fromkeys(x for x in (d, now, *choices) if x))})
    return {"keys": out, "models": parts}


async def save_models(db: Any, business_id: uuid.UUID, wanted: dict[str, str]) -> None:
    known = {p["part"]: p for p in (await view(db, business_id))["models"]}
    for p, v in wanted.items():
        if p not in known or v not in known[p]["choices"]:
            raise Refused("Choose a model from the list.")
    value = {p: v for p, v in {**await _saved(db, business_id), **wanted}.items() if v != known[p]["usual"]}
    row = await db.get(BusinessSetting, (business_id, MODELS))
    if row:
        row.value = value
    else:
        db.add(BusinessSetting(business_id=business_id, key=MODELS, value=value))
    await db.commit()


async def _try(key: str, model: str, speech: bool = False) -> str | None:
    """None = works. One tiny question; costs less than a paisa or two."""
    body: dict[str, Any] = {"contents": [{"parts": [{"text": "Say: ready" if speech else "Answer with the word ready."}]}]}
    if speech:
        body["generationConfig"] = {"responseModalities": ["AUDIO"], "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Kore"}}}}
    try:
        async with httpx.AsyncClient(timeout=20.0) as c:
            r = await c.post(f"{GOOGLE}/models/{model}:generateContent", headers=_auth("gemini", key), json=body)
        return None if r.status_code == 200 else _why(r.status_code)
    except httpx.HTTPError:
        return _why(0)


async def test(db: Any, business_id: uuid.UUID) -> list[dict[str, Any]]:
    """Tries every part for real, so the owner does not find out in the middle of a talk."""
    key = (await _keys(db, business_id))["gemini"]
    if not key:
        raise Refused("Add the Google key first.")
    m = {**_defaults(), **await _saved(db, business_id)}

    async def live() -> str | None:
        if not m["live"]:
            return "Live talk is turned off on the server."
        ok = await live_voice.one_time_key(key, live_voice.setup(m["live"], m["voice"], "Say hello.", []), 60)
        return None if ok else "Google did not allow live talk for this key and model."

    parts = ("answers", "photo", "speech", "live")
    got = await asyncio.gather(_try(key, m["answers"]), _try(key, m["photo"]), _try(key, m["speech"], True), live())
    return [{"part": p, "ok": why is None, "why": why} for p, why in zip(parts, got, strict=True)]
