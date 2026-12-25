"""The page a person looks at, as the real record in the database: "this one" is then exact and never guessed from words.

The record is read through the same report tool, so roles hold here too: staff get no money.
"""
from __future__ import annotations

import re
from typing import Any

from app.services.agent_reports_more import guide
from app.services.tool_registry import ToolContext, ToolError, ToolRegistry

_ID = r"([0-9a-f]{8}-[0-9a-f-]{27})"
_RECORDS: tuple[tuple[str, str], ...] = (
    (rf"/purchase/(?:detail|edit|receive)/{_ID}", "bill"), (rf"/staff/receive/{_ID}", "bill"), (rf"/reports/purchase/{_ID}", "bill"),
    (rf"/catalog/item/{_ID}(?:/.*)?", "item"), (rf"/stock/{_ID}/history", "item"), (rf"/stock/intelligence/{_ID}", "item"), (rf"/reports/item/{_ID}", "item"), (rf"/barcode/print/{_ID}", "item"),
    (rf"/supplier/{_ID}(?:/.*)?", "supplier"), (rf"/broker/{_ID}(?:/.*)?", "broker"),
    (rf"/catalog/category/{_ID}/type/{_ID}(?:/.*)?", "category"), (rf"/catalog/category/{_ID}(?:/.*)?", "category"),
)
# Pages that show one answer: the topic that holds the same figures.
_LISTS = {
    "/stock/low-stock": "low_stock", "/stock/reorder": "low_stock", "/stock/reorder-suggestions": "low_stock", "/stock/dead": "moving", "/stock/slow-moving": "moving", "/stock/fast-moving": "moving",
    "/staff/deliveries": "deliveries", "/contacts": "lists", "/catalog": "lists",
}


def record_of(route: str) -> tuple[str, str] | None:
    """("bill", id) for a page that shows one record."""
    path = (route or "").split("?")[0].split("#")[0].rstrip("/").lower()
    for pattern, what in _RECORDS:
        if m := re.fullmatch(pattern, path):
            return what, m.groups()[-1]
    return None


def topic_of(route: str) -> str | None:
    return _LISTS.get((route or "").split("?")[0].rstrip("/"))


def steps_of(route: str) -> dict[str, Any] | None:
    path = (route or "").split("?")[0].rstrip("/") or "/"
    return next((t for t in guide() if t.get("match") and re.search(t["match"], path)), None)


async def page_facts(registry: ToolRegistry, ctx: ToolContext, route: str, name: str = "") -> dict[str, Any] | None:
    """{page, what, id, record, guide}: ``record`` is the report of what is open, read now from the database."""
    if not route:
        return None
    out: dict[str, Any] = {"page": name, "route": route}
    if hit := record_of(route):
        try:
            data = await registry.call_read("report", {"topic": hit[0], "id": hit[1]}, ctx)
            if not data.get("missing"):
                out |= {"what": hit[0], "id": hit[1], "name": data.get("about") or data.get("title"), "record": data}
        except ToolError:
            pass  # not there any more, or not for this person: only the page's name is known
    if t := steps_of(route):
        out["guide"] = t["key"]
    if topic := topic_of(route):
        out["topic"] = topic
    return out


def for_ai(page: dict[str, Any]) -> dict[str, Any]:
    """The short form the AI reads: which record is open and its one sentence. The figures come through the report tool."""
    out = {k: page[k] for k in ("page", "what", "id", "name", "guide", "topic") if page.get(k)}
    say = (page.get("record") or {}).get("say") or {}
    return {**out, "answer": say["en"]} if say.get("en") else out
