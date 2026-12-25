import asyncio
import os
import sys
import time
from pathlib import Path

# Ensure `app` package resolves when running pytest from repo root or backend/
_root = Path(__file__).resolve().parents[1]
if str(_root) not in sys.path:
    sys.path.insert(0, str(_root))

# The shop's clock. GitHub runs on UTC, where it is still yesterday from midnight to 05:30 in India: "today" in a test must be the shop's today.
if hasattr(time, "tzset"):
    os.environ["TZ"] = "Asia/Kolkata"
    time.tzset()

# Use shared-cache in-memory SQLite so async API sessions and sync seed helpers
# see the same schema without touching user temp/OneDrive folders.
# Force test mode so Settings prefers env over .env (see app/config.py settings_customise_sources).
os.environ["APP_ENV"] = "test"
# Never touch a developer Redis from tests; multi-worker tests inject fakeredis explicitly.
os.environ["REDIS_URL"] = ""
# Tests bootstrap users via POST /v1/auth/register (disabled in production by default).
os.environ["ALLOW_PUBLIC_REGISTRATION"] = "1"
# TEST_DATABASE_URL: the same tests on a throwaway Postgres that ran every migration (never a real shop's database).
_PG = os.environ.get("TEST_DATABASE_URL", "")
os.environ["DATABASE_URL"] = _PG or "sqlite+aiosqlite:///file:hexa_pytest?mode=memory&cache=shared&uri=true"
# `database.py` prefers DATABASE_POOLER_URL over DATABASE_URL when set — force single test DB.
os.environ["DATABASE_POOLER_URL"] = ""
# Disable dev shortcut so async engine uses DATABASE_URL (same file as bootstrap sync seed).
os.environ["HEXA_USE_SQLITE"] = "0"
# Aggregation read budgets use 0 under tests (no asyncio.wait_for cap).
os.environ["API_READ_BUDGET_SECONDS"] = "0"
# Isolate tests from developer .env LLM keys (avoids flaky / suspended API calls).
for _k in ("GOOGLE_AI_API_KEY", "GROQ_API_KEY", "OPENAI_API_KEY"):
    os.environ[_k] = ""


if _PG:  # each test client call has its own event loop, so connections cannot be kept between them
    import sqlalchemy.ext.asyncio as _sa
    from sqlalchemy.pool import NullPool

    _make = _sa.create_async_engine
    _sa.create_async_engine = lambda url, **kw: _make(url, poolclass=NullPool, **{k: v for k, v in kw.items() if not k.startswith("pool") and k != "max_overflow"})


def _create_all_tables() -> None:
    """Run before test modules import TestClient — module-level clients may run before lifespan."""
    import app.models  # noqa: F401 — register ItemCategory, CatalogItem, etc.
    from app.database import engine
    from app.models import Base

    async def _go() -> None:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

    asyncio.run(_go())


if not _PG:
    _create_all_tables()


import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def _by_day(monkeypatch):
    """Alerts wait at night. A test must not depend on the hour it runs at; the test of the night sets its own."""
    from app.services import alert_rules

    monkeypatch.setattr(alert_rules, "night", lambda now=None: False)


@pytest.fixture(autouse=True)
def _reset_rate_limiters():
    """Per-IP login limits are per-minute; the suite logs in far more often than that."""
    from app.routers import auth, public_items

    for lim in (
        auth._LOGIN_IP_LIMITER,
        auth._FORGOT_IP_LIMITER,
        auth._FORGOT_EMAIL_LIMITER,
        public_items._PUBLIC_IP_LIMITER,
    ):
        lim.reset()
    yield


@pytest.fixture(autouse=True)
def _shared_connection_is_free():
    """Tests share one SQLite connection. Its lock stays with the first event loop that had to wait for it,
    so a later test with calls at the same moment would fail. Each test gets a new lock."""
    if not _PG:
        from app.database import engine

        engine.sync_engine.pool.connection.dbapi_connection._execute_mutex = asyncio.Lock()
