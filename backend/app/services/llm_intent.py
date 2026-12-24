"""Minimal JSON helpers for purchase scan AI parsing.

The general in-app assistant was removed for Harisree, but the purchase bill
scanner still needs provider-specific strict JSON helpers.
"""

from __future__ import annotations

import json
import re
from typing import Any

import httpx

from app.services import ai_meter
from app.config import Settings


def _parse_json_loose(text: str) -> dict[str, Any]:
    s = (text or "").strip()
    if not s:
        return {}
    if s.startswith("```"):
        s = re.sub(r"^```(?:json)?\s*", "", s, flags=re.IGNORECASE)
        s = re.sub(r"\s*```$", "", s)
    try:
        d = json.loads(s)
        return d if isinstance(d, dict) else {}
    except Exception:
        pass
    start = s.find("{")
    end = s.rfind("}")
    if start >= 0 and end > start:
        try:
            d = json.loads(s[start : end + 1])
            return d if isinstance(d, dict) else {}
        except Exception:
            return {}
    return {}


async def _gemini_json(prompt: str, settings: Settings, api_key: str) -> dict[str, Any] | None:
    model = getattr(settings, "gemini_model", None) or "gemini-3.5-flash-lite"
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{model}:generateContent"
    )
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0,
            "response_mime_type": "application/json",
        },
    }
    async with httpx.AsyncClient(timeout=60.0) as client:
        res = await client.post(url, headers={"x-goog-api-key": api_key}, json=payload)  # not in the address: addresses get logged
        res.raise_for_status()
    data = res.json()
    ai_meter.count(model, data)
    text = (
        data.get("candidates", [{}])[0]
        .get("content", {})
        .get("parts", [{}])[0]
        .get("text", "")
    )
    return _parse_json_loose(text)


async def _openai_json(
    prompt: str,
    settings: Settings,
    api_key: str,
    *,
    base_url: str = "https://api.openai.com/v1",
    model: str | None = None,
) -> dict[str, Any] | None:
    model = model or getattr(settings, "openai_model_parse", None) or "gpt-4o-mini"
    payload = {
        "model": model,
        "max_tokens": 4000,
        "temperature": 0,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": "Return only valid JSON."},
            {"role": "user", "content": prompt},
        ],
    }
    headers = {"Authorization": f"Bearer {api_key}"}
    async with httpx.AsyncClient(timeout=60.0) as client:
        res = await client.post(
            f"{base_url}/chat/completions",
            headers=headers,
            json=payload,
        )
        res.raise_for_status()
    data = res.json()
    ai_meter.count(model, data)
    text = data.get("choices", [{}])[0].get("message", {}).get("content", "")
    return _parse_json_loose(text)


async def _groq_json(prompt: str, settings: Settings, api_key: str) -> dict[str, Any] | None:
    payload = {
        "model": getattr(settings, "groq_model", None) or "openai/gpt-oss-120b",
        "temperature": 0,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": "Return only valid JSON."},
            {"role": "user", "content": prompt},
        ],
    }
    headers = {"Authorization": f"Bearer {api_key}"}
    async with httpx.AsyncClient(timeout=60.0) as client:
        res = await client.post(
            "https://api.groq.com/openai/v1/chat/completions",
            headers=headers,
            json=payload,
        )
        res.raise_for_status()
    data = res.json()
    ai_meter.count("groq", data)
    text = data.get("choices", [{}])[0].get("message", {}).get("content", "")
    return _parse_json_loose(text)

