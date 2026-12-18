"""Serialize 'check name is free, then insert' so a double submit cannot create two rows.

In-process asyncio lock per key (works for the single-process SQLite dev server and
for one worker) plus a Postgres advisory transaction lock (works across workers).
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

_locks: dict[str, tuple[asyncio.Lock, int]] = {}


@asynccontextmanager
async def serialize_create(db: AsyncSession, key: str):
    lock, users = _locks.get(key) or (asyncio.Lock(), 0)
    _locks[key] = (lock, users + 1)
    try:
        async with lock:
            try:
                bind = db.get_bind()
                dialect = (bind.dialect.name or "").lower() if bind is not None else ""
            except Exception:  # noqa: BLE001
                dialect = ""
            if dialect == "postgresql":
                await db.execute(
                    text("SELECT pg_advisory_xact_lock(hashtext(:k)::bigint)"), {"k": key}
                )
            yield
    finally:
        lock, users = _locks[key]
        if users <= 1:
            _locks.pop(key, None)
        else:
            _locks[key] = (lock, users - 1)
