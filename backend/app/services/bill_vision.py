"""Read a photographed purchase bill with a vision model (Gemini). Output is a draft only: callers
must show it to the user for confirmation; nothing here saves a purchase."""

from __future__ import annotations

import base64
import logging
import re
from typing import Any

import httpx

from app.config import Settings
from app.services.llm_intent import _parse_json_loose

logger = logging.getLogger(__name__)

MAX_IMAGE_BYTES = 8 * 1024 * 1024
_MAGIC = ((b"\xff\xd8\xff", "image/jpeg"), (b"\x89PNG\r\n\x1a\n", "image/png"), (b"RIFF", "image/webp"))
MAX_PDF_PAGES = 12

PROMPT = (
    "You read photographed wholesale purchase bills (India, rupees). Extract JSON with keys: "
    "supplier_name (string or null), bill_no (string or null), "
    "lines (array of {item_name, qty, unit, rate}), confidence (0-1). "
    "qty is the number of units bought. unit is one of bag, box, tin, piece, kg. "
    "rate is the price per unit as printed (number, no currency sign). "
    "Copy numbers exactly as printed; use null when unreadable. Never guess or invent lines. "
    "Return JSON only."
)


def sniff_image_mime(data: bytes) -> str | None:
    for magic, mime in _MAGIC:
        if data.startswith(magic) and (mime != "image/webp" or data[8:12] == b"WEBP"):
            return mime
    return None


def decode_image(b64: str) -> tuple[bytes, str] | None:
    """(bytes, mime) when the payload is a supported image, else None. Accepts data: URIs."""
    if not b64:
        return None
    if b64.startswith("data:") and "," in b64:
        b64 = b64.split(",", 1)[1]
    try:
        raw = base64.b64decode(b64, validate=False)
    except Exception:  # noqa: BLE001
        return None
    if len(raw) > MAX_IMAGE_BYTES:
        return None
    mime = sniff_image_mime(raw)
    return (raw, mime) if mime else None


def decode_page(b64: str) -> tuple[bytes, str] | None:
    """A photo, or a PDF of a few pages."""
    got = decode_image(b64)
    if got or not b64:
        return got
    try:
        raw = base64.b64decode(b64.split(",", 1)[1] if b64.startswith("data:") and "," in b64 else b64, validate=False)
    except Exception:  # noqa: BLE001
        return None
    pages = len(re.findall(rb"/Type\s*/Page(?![s\w])", raw))
    return (raw, "application/pdf") if raw.startswith(b"%PDF-") and len(raw) <= MAX_IMAGE_BYTES and pages <= MAX_PDF_PAGES else None


async def _gemini_vision(raw: bytes, mime: str, settings: Settings, key: str) -> dict[str, Any] | None:
    model = getattr(settings, "gemini_model", None) or "gemini-3.5-flash-lite"
    payload = {
        "contents": [
            {"parts": [{"text": PROMPT}, {"inline_data": {"mime_type": mime, "data": base64.b64encode(raw).decode()}}]}
        ],
        "generationConfig": {"temperature": 0, "response_mime_type": "application/json"},
    }
    async with httpx.AsyncClient(timeout=90.0) as client:
        res = await client.post(
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
            headers={"x-goog-api-key": key},
            json=payload,
        )
        res.raise_for_status()
    parts = res.json().get("candidates", [{}])[0].get("content", {}).get("parts", [{}])
    return _parse_json_loose(parts[0].get("text", ""))


async def _openrouter_vision(raw: bytes, mime: str, settings: Settings, key: str) -> dict[str, Any] | None:
    model = getattr(settings, "openrouter_model", None) or "openai/gpt-4.1-mini"
    url = f"data:{mime};base64,{base64.b64encode(raw).decode()}"
    payload = {
        "model": model,
        "max_tokens": 3000,
        "temperature": 0,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "user", "content": [{"type": "text", "text": PROMPT}, {"type": "image_url", "image_url": {"url": url}}]}
        ],
    }
    async with httpx.AsyncClient(timeout=90.0) as client:
        res = await client.post(
            "https://openrouter.ai/api/v1/chat/completions", headers={"Authorization": f"Bearer {key}"}, json=payload
        )
        res.raise_for_status()
    return _parse_json_loose(res.json().get("choices", [{}])[0].get("message", {}).get("content", ""))


def _num(v: Any) -> float:
    try:
        return max(float(str(v).replace(",", "")), 0.0)
    except (TypeError, ValueError):
        return 0.0


def clean_bill(data: dict[str, Any] | None) -> dict[str, Any]:
    """Validate the model output: drop junk lines, normalise units, clamp confidence."""
    from app.services.ocr_parser import normalize_purchase_unit

    data = data if isinstance(data, dict) else {}
    lines: list[dict[str, Any]] = []
    for ln in data.get("lines") or data.get("items") or []:
        if not isinstance(ln, dict):
            continue
        name = str(ln.get("item_name") or ln.get("name") or "").strip()
        qty = _num(ln.get("qty"))
        if not name or qty <= 0:
            continue
        lines.append(
            {
                "item_name": name[:200],
                "qty": qty,
                "unit": normalize_purchase_unit(str(ln.get("unit") or "kg")),
                "landing_cost": _num(ln.get("rate") or ln.get("landing_cost")),
            }
        )
    conf = _num(data.get("confidence"))
    sup = str(data.get("supplier_name") or "").strip() or None
    bill = str(data.get("bill_no") or "").strip() or None
    return {"lines": lines[:100], "supplier_name": sup, "bill_no": bill, "confidence": min(conf, 1.0)}


async def read_bill_image(
    raw: bytes, mime: str, *, settings: Settings, keys: dict[str, str | None]
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Try Gemini, then OpenRouter. Returns (cleaned bill, meta). Never raises."""
    runners = []
    if keys.get("gemini"):
        runners.append(("gemini", _gemini_vision, keys["gemini"]))
    if keys.get("openrouter"):
        runners.append(("openrouter", _openrouter_vision, keys["openrouter"]))
    errors: list[str] = []
    for name, fn, key in runners:
        try:
            out = await fn(raw, mime, settings, key or "")
            if out:
                return clean_bill(out), {"provider_used": name, "vision": True}
            errors.append(f"{name}:empty")
        except Exception as e:  # noqa: BLE001 - try the next provider
            errors.append(f"{name}:{type(e).__name__}")
            logger.warning("bill vision via %s failed: %s", name, type(e).__name__)
    return clean_bill(None), {"provider_used": None, "vision": True, "errors": errors}
