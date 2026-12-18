"""Shared cleaning for user-typed names (suppliers, categories, items)."""

from __future__ import annotations

import re

# C0 controls (NUL breaks PostgreSQL text columns) and DEL; tab/newline/CR are
# whitespace and get collapsed below.
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def clean_name(v: str) -> str:
    """Collapse whitespace, reject control characters and empty names."""
    if _CONTROL.search(v):
        raise ValueError("name contains invalid characters")
    out = " ".join(v.split())
    if not out:
        raise ValueError("name must not be empty or whitespace")
    return out
