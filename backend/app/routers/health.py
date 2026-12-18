import asyncio
import logging
import time

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.responses import JSONResponse, Response

from app.alembic_head import behind_by, latest_head
from app.config import Settings, get_settings
from app.database import get_db

router = APIRouter(tags=["health"])
logger = logging.getLogger("harisree.health")



@router.get("/")
async def root():
    """Avoid a bare 404 at the API origin — browsers often open `/` first."""
    return {
        "service": "Harisree Warehouse API",
        "docs": "/docs",
        "openapi_json": "/openapi.json",
        "health": "/health",
        "health_ready": "/health/ready",
        "hint": "The operator admin app is the Vite dev server (see ADMIN_URL in backend settings), path /login.",
    }


@router.head("/")
async def root_head():
    """Uptime probes often use HEAD; without this, Starlette returns 405 for HEAD /."""
    return Response(status_code=200)


@router.get("/health/live")
async def health_live():
    """Instant liveness health check (no DB)."""
    return {"alive": True}


@router.get("/health")
async def health(settings: Settings = Depends(get_settings)):
    """Liveness + non-secret config hints for smoke tests."""
    prov = (settings.ai_provider or "stub").strip().lower()
    gemini_k = bool((settings.google_ai_api_key or "").strip())
    groq_k = bool((settings.groq_api_key or "").strip())
    openai_k = bool((settings.openai_api_key or "").strip())
    openrouter_k = bool((settings.openrouter_api_key or "").strip())
    ai_key_env = bool(gemini_k or groq_k or openai_k or openrouter_k)
    # Assistant always usable (stub rules + grounded queries); LLM intent needs provider + key.
    ai_ready = prov == "stub" or ai_key_env
    # Failover-ready when any key exists (Gemini -> Groq -> OpenAI order at runtime).
    llm_failover_ready = ai_key_env and bool(settings.enable_ai)
    intent_llm_active = llm_failover_ready
    if intent_llm_active:
        ai_status = "llm_ready"
    elif prov == "stub" or not prov:
        ai_status = "rules_only"
    else:
        ai_status = "missing_api_key"
    return {
        "status": "ok",
        "app_env": settings.app_env,
        "ai_provider": prov,
        "ai_keys_set_in_env": ai_key_env,
        "gemini_key_set_in_env": gemini_k,
        "groq_key_set_in_env": groq_k,
        "openai_key_set_in_env": openai_k,
        "openrouter_key_set_in_env": openrouter_k,
        "llm_failover_ready": llm_failover_ready,
        "enable_ai": settings.enable_ai,
        "ai_ready": ai_ready,
        "intent_llm_active": intent_llm_active,
        "ai_status": ai_status,
        "assistant_ready": True,
        "redis_url_set": bool((settings.redis_url or "").strip()),
        "shared_state": __import__("app.services.shared_state", fromlist=["x"]).backend_name(),
    }


@router.get("/health/ready")
async def health_ready(db: AsyncSession = Depends(get_db)):
    """Readiness for load balancers and uptime monitors.

    Returns **200** when `SELECT 1` succeeds; **503** if the database is unreachable.
    Response includes **db_ms** — use with `SLOW_HTTP` / `HTTP 503` to correlate.
    """
    t0 = time.perf_counter()
    try:
        await asyncio.wait_for(db.execute(text("SELECT 1")), timeout=3.0)
    except Exception:  # noqa: BLE001
        logger.exception("health_ready: SELECT 1 failed")
        ms = int((time.perf_counter() - t0) * 1000)
        return JSONResponse(
            status_code=503,
            content={
                "status": "unhealthy",
                "db": "down",
                "db_ms": ms,
            },
        )
    ms = int((time.perf_counter() - t0) * 1000)
    schema: dict[str, object] = {"delivery_pipeline": False, "received_qty_column": False}
    try:
        is_sqlite = db.get_bind().dialect.name == "sqlite"
        try:
            ver = await db.execute(
                text("SELECT version_num FROM alembic_version LIMIT 1")
            )
            schema["alembic_version"] = ver.scalar()
        except Exception:  # noqa: BLE001
            if not is_sqlite:
                raise
            await db.rollback()  # SQLite built via create_all has no alembic table
            schema["alembic_version"] = None
        if is_sqlite:
            # Local/dev SQLite is built by create_all: probe columns via PRAGMA and
            # skip Postgres-only checks (information_schema, pg_constraint, alembic head).
            async def _has_col(table: str, column: str) -> bool:
                rows = await db.execute(text(f"PRAGMA table_info({table})"))
                return any(r[1] == column for r in rows.fetchall())

            schema["received_qty_column"] = await _has_col(
                "trade_purchase_lines", "received_qty"
            )
            schema["delivery_pipeline"] = await _has_col(
                "trade_purchases", "delivery_status"
            )
            schema["staff_activity_v2"] = True
            schema["schema_behind_by"] = 0
            schema["schema_ok"] = bool(
                schema["received_qty_column"] and schema["delivery_pipeline"]
            )
        else:
            col = await db.execute(
                text(
                    """
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public'
                      AND table_name = 'trade_purchase_lines'
                      AND column_name = 'received_qty'
                    LIMIT 1
                    """
                )
            )
            schema["received_qty_column"] = col.scalar() is not None
            ds = await db.execute(
                text(
                    """
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public'
                      AND table_name = 'trade_purchases'
                      AND column_name = 'delivery_status'
                    LIMIT 1
                    """
                )
            )
            schema["delivery_pipeline"] = ds.scalar() is not None
            chk = await db.execute(
                text(
                    """
                    SELECT pg_get_constraintdef(oid)
                    FROM pg_constraint
                    WHERE conname = 'staff_activity_log_action_type_check'
                    LIMIT 1
                    """
                )
            )
            constraint_def = (chk.scalar() or "").upper()
            schema["staff_activity_v2"] = "STOCK_PHYSICAL_UPDATE" in constraint_def
            ver_str = str(schema.get("alembic_version") or "")
            schema["schema_behind_by"] = behind_by(ver_str)
            schema["schema_ok"] = ver_str == latest_head() and bool(
                schema.get("staff_activity_v2")
            )
    except Exception:  # noqa: BLE001
        logger.exception("health_ready: schema probe failed")
        schema.setdefault("schema_ok", False)
    return {
        "status": "ok",
        "db": "ok",
        "db_ms": ms,
        "schema": schema,
        "schema_ok": bool(schema.get("schema_ok")),
        "expected_alembic_head": latest_head(),
        "stock_sync_ready": bool(
            schema.get("delivery_pipeline") and schema.get("received_qty_column")
        ),
    }


@router.get("/health/db-check")
async def health_db_check(db: AsyncSession = Depends(get_db)):
    """Verify core ORM tables respond (SQLite / Postgres)."""
    try:
        await db.execute(text("SELECT COUNT(*) FROM trade_purchases"))
        await db.execute(text("SELECT COUNT(*) FROM item_categories"))
        return {"status": "ok", "tables": "trade_purchases, item_categories verified"}
    except Exception as e:  # noqa: BLE001
        logger.exception("db-check failed")
        del e
        return {"status": "error", "detail": "Database check failed"}


@router.get("/health/app-version")
async def app_version() -> dict:
    """Public, non-sensitive: lets the app offer an update and the install page link the APK."""
    from app.config import get_settings

    st = get_settings()
    return {
        "latest": st.app_latest_version,
        "min_supported": st.app_min_supported_version,
        "android_apk_url": st.app_android_apk_url,
    }
