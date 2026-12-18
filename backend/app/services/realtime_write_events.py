"""Map successful catalog / contact writes to realtime events.

Other open sessions poll /realtime/recent; without these events they only see a new
item, supplier or broker after they happen to reload that list. Purchases and stock
publish their own, richer events, so they are deliberately not matched here.
"""

from __future__ import annotations

import re
import uuid
from typing import NamedTuple

_WRITE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})

# (route regex after /v1/businesses/<id>/, event type, entity)
_RULES: tuple[tuple[re.Pattern[str], str, str], ...] = (
    (re.compile(r"^item-categories(/|$)"), "catalog.changed", "category"),
    (re.compile(r"^catalog-items(/|$)"), "catalog.changed", "item"),
    (re.compile(r"^catalog/items/"), "catalog.changed", "item"),
    (re.compile(r"^suppliers(/|$)"), "contacts.changed", "supplier"),
    (re.compile(r"^brokers(/|$)"), "contacts.changed", "broker"),
)
_PREFIX = re.compile(r"^/v1/businesses/([0-9a-fA-F-]{36})/(.*)$")


class WriteEvent(NamedTuple):
    business_id: uuid.UUID
    type: str
    entity: str


def event_for_write(method: str, path: str) -> WriteEvent | None:
    if method.upper() not in _WRITE_METHODS:
        return None
    m = _PREFIX.match(path)
    if not m:
        return None
    try:
        business_id = uuid.UUID(m.group(1))
    except ValueError:
        return None
    rest = m.group(2)
    for pattern, etype, entity in _RULES:
        if pattern.match(rest):
            return WriteEvent(business_id, etype, entity)
    return None
