import asyncio
import json
import logging
import os
import re
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from app.services import shared_state
from fastapi import FastAPI
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, ProgrammingError, SQLAlchemyError
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.requests import Request
from starlette.responses import Response
from starlette.responses import JSONResponse

from app.config import get_settings
from app.agent_debug_log import agent_debug_log
from app.agent_debug_log import agent_debug_log
from app.db_resilience import is_sa_infrastructure_failure

from app.database import async_session_factory, engine, is_sqlite_runtime
from app.sqlite_bootstrap import apply_sqlite_bootstrap
from app.routers import (
    agent_chats,
    ai_setup,
    learning,
    agent_live,
    agent_tools,
    agent_waiting,
    mcp,
    oauth,
    push,
    connections,
    sales,
    auth,
    catalog,
    app_health,
    client_errors,
    contacts,
    exports,
    health,
    me,
    media,
    owner_ops,
    public_items,
    realtime,
    reports_trade,
    report_views,
    search,
    trade_purchases,
    damage_reports,
    stock,
    stock_audits,
    operations,
    users,
    notifications,
)

logger = logging.getLogger(__name__)

_BUSINESS_ROUTE_PREFIX_RE = re.compile(r"^/v1/businesses/([^/]+)/")

_GET_CACHE_CONTROL_RULES: tuple[tuple[re.Pattern[str], int], ...] = (
    (re.compile(r"^/v1/businesses/[^/]+/stock/list(?:/compact)?$"), 0),
    (re.compile(r"^/v1/businesses/[^/]+/stock/alerts/summary$"), 0),
    (re.compile(r"^/v1/businesses/[^/]+/stock/delivery-indicator-counts$"), 0),
    (re.compile(r"^/v1/businesses/[^/]+/dashboard$"), 0),
    (re.compile(r"^/v1/businesses/[^/]+/reports/home-overview$"), 0),
    (re.compile(r"^/v1/businesses/[^/]+/reports/trade-summary$"), 0),
    (re.compile(r"^/v1/businesses/[^/]+/catalog-items$"), 0),
)


def _apply_get_cache_control(request: Request, response) -> None:
    if request.method != "GET":
        return
    if response.status_code < 200 or response.status_code >= 300:
        return
    if response.headers.get("cache-control"):
        return
    path = request.url.path
    for pattern, max_age in _GET_CACHE_CONTROL_RULES:
        if pattern.search(path):
            response.headers["Cache-Control"] = f"private, max-age={max_age}"
            return


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.server_ready = False
    settings = get_settings()
    settings.validate_production_safety()
    logging.basicConfig(level=getattr(logging, settings.log_level.upper(), logging.INFO))

    if settings.sentry_dsn:
        try:
            import sentry_sdk

            sentry_sdk.init(
                dsn=settings.sentry_dsn,
                environment=settings.app_env,
                traces_sample_rate=0.1 if settings.app_env == "production" else 0.0,
            )
            logger.info("Sentry initialized")
        except Exception as e:  # noqa: BLE001
            logger.warning("Sentry init failed: %s", e)

    logger.info(
        "Observability: log_level=%s slow_http_warning_ms=%s request_id_echo=%s "
        "sentry=%s db_slow_query_ms=%s api_read_budget_s=%s http_access_log_all=%s",
        settings.log_level,
        settings.http_slow_request_warning_ms,
        settings.http_propagate_request_id,
        bool(settings.sentry_dsn),
        settings.database_slow_query_log_ms,
        settings.api_read_budget_seconds,
        getattr(settings, "http_access_log_all", False),
    )

    async with engine.begin() as conn:
        if is_sqlite_runtime():
            await conn.run_sync(apply_sqlite_bootstrap)
        else:
            logger.info(
                "Postgres: schema is managed by Alembic only — run `alembic upgrade head` before deploy. "
                "Startup does not execute create_all or ad-hoc ALTERs."
            )

    if not is_sqlite_runtime() and os.getenv("AUTO_MIGRATE", "").strip() in {"1", "true", "TRUE", "yes", "YES"}:
        try:
            from alembic import command
            from alembic.config import Config

            # Production start runs migrations from the `backend/` directory.
            # is often available as a relative path. We keep a few fallbacks to
            # avoid fragile assumptions about the current working directory.
            candidates = [
                Path("alembic.ini"),
                Path(__file__).resolve().parents[2] / "alembic.ini",
                Path(__file__).resolve().parents[3] / "alembic.ini",
            ]
            ini_path = next((p for p in candidates if p.exists()), None)
            if ini_path is None:
                raise RuntimeError("alembic.ini not found (AUTO_MIGRATE enabled)")

            cfg = Config(str(ini_path))
            # Defensive: if config did not load, force the script location.
            if not cfg.get_main_option("script_location"):
                cfg.set_main_option("script_location", "alembic")
            command.upgrade(cfg, "head")
            logger.info("Alembic: upgraded to head (AUTO_MIGRATE enabled)")
        except Exception as e:  # noqa: BLE001
            logger.exception("Alembic: upgrade failed (AUTO_MIGRATE enabled): %s", e)
            raise

    if not is_sqlite_runtime():
        try:
            async with async_session_factory() as sess:
                await sess.execute(text("SELECT 1"))
            logger.info("Postgres warmup: SELECT 1 ok")
        except Exception as e:  # noqa: BLE001
            logger.warning(
                "Postgres warmup failed (non-fatal) | %s | %s",
                type(e).__name__,
                e,
            )
        run_backfill = os.getenv("AUTO_STOCK_BACKFILL_ON_START", "true").strip().lower()
        if run_backfill not in {"0", "false", "no"}:
            try:
                from scripts.backfill_purchase_stock_commit import run as run_stock_backfill

                await run_stock_backfill(business_id=None, dry_run=False)
                logger.info("Stock backfill: startup repair completed")
            except Exception as e:  # noqa: BLE001
                logger.warning("Stock backfill skipped/failed: %s", e, exc_info=True)

    from app.services.app_health import catcher

    if catcher not in logging.getLogger().handlers:
        logging.getLogger().addHandler(catcher)

    low_stock_task: asyncio.Task | None = None
    idle_delivery_task: asyncio.Task | None = None

    async def _low_stock_notify_hourly() -> None:
        """Best-effort hourly scan: items below reorder → per-user notification rows."""
        await asyncio.sleep(60)
        from app.services.low_stock_notifications import run_low_stock_notification_scan

        while True:
            try:
                if not shared_state.claim_job_run("low_stock_scan", 3000):
                    await asyncio.sleep(3600)
                    continue
                async with async_session_factory() as db:
                    n = await run_low_stock_notification_scan(db)
                    if n:
                        logger.info("low_stock_notification_scan: queued %s new notifications", n)
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001
                logger.warning("low_stock_notification_scan failed: %s", e, exc_info=True)
            await asyncio.sleep(3600)

    async def _idle_delivery_notify_hourly() -> None:
        await asyncio.sleep(120)
        from app.services.scheduled_notification_jobs import (
            run_idle_delivery_notification_scan,
        )

        while True:
            try:
                if not shared_state.claim_job_run("idle_delivery_scan", 3000):
                    await asyncio.sleep(3600)
                    continue
                async with async_session_factory() as db:
                    n = await run_idle_delivery_notification_scan(db)
                    if n:
                        logger.info("idle_delivery_scan: queued %s notifications", n)
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001
                logger.warning("idle_delivery_scan failed: %s", e, exc_info=True)
            await asyncio.sleep(3600)

    try:
        low_stock_task = asyncio.create_task(_low_stock_notify_hourly())
        idle_delivery_task = asyncio.create_task(_idle_delivery_notify_hourly())
        logger.info("Background: low_stock hourly notification task started")
    except Exception as e:  # noqa: BLE001
        logger.warning("Background: low_stock task not started: %s", e)

    scheduler = None
    try:
        from zoneinfo import ZoneInfo

        from apscheduler.schedulers.asyncio import AsyncIOScheduler

        scheduler = AsyncIOScheduler(timezone=ZoneInfo("Asia/Kolkata"))

        async def _due_soon_tick() -> None:
            from app.services.scheduled_notification_jobs import run_due_soon_payment_scan

            try:
                async with async_session_factory() as sess:
                    n = await run_due_soon_payment_scan(sess)
                    if n:
                        logger.info("due_soon_reminder: %s notifications", n)
            except Exception as e:  # noqa: BLE001
                logger.warning("due_soon_reminder failed: %s", e, exc_info=True)

        async def _evening_physical_tick() -> None:
            from app.services.scheduled_notification_jobs import (
                run_evening_summary,
            )

            try:
                async with async_session_factory() as sess:
                    n = await run_evening_summary(sess)
                    if n:
                        logger.info("evening_physical_reminder: %s notifications", n)
            except Exception as e:  # noqa: BLE001
                logger.warning("evening_physical_reminder failed: %s", e, exc_info=True)

        async def _daily_summary_tick() -> None:
            from app.services.scheduled_notification_jobs import run_daily_summary

            try:
                async with async_session_factory() as sess:
                    n = await run_daily_summary(sess)
                    if n:
                        logger.info("daily_summary: %s notifications", n)
            except Exception as e:  # noqa: BLE001
                logger.warning("daily_summary failed: %s", e, exc_info=True)

        async def _periodic_report_tick(period: str) -> None:
            from app.services.scheduled_notification_jobs import run_periodic_ai_report

            try:
                async with async_session_factory() as sess:
                    n = await run_periodic_ai_report(sess, period)
                    if n:
                        logger.info("%s_report: %s notifications", period, n)
            except Exception as e:  # noqa: BLE001
                logger.warning("%s_report failed: %s", period, e, exc_info=True)

        async def _weekly_report_tick() -> None:
            await _periodic_report_tick("week")

        async def _monthly_report_tick() -> None:
            await _periodic_report_tick("month")

        async def _db_keepalive_tick() -> None:
            """Best-effort Postgres keepalive for hosted free-tier databases."""
            if is_sqlite_runtime():
                return
            try:
                async with async_session_factory() as sess:
                    await sess.execute(text("SELECT 1"))
                logger.info("db_keepalive: SELECT 1 ok")
            except Exception as e:  # noqa: BLE001
                logger.warning("db_keepalive failed: %s", e, exc_info=True)

        async def _minute_tick() -> None:
            """Every minute: keep the faults of this process and tell the owner about new ones or a failed update."""
            from app.services import app_health

            try:
                async with async_session_factory() as sess:
                    await app_health.warn_owner(sess, await app_health.keep_faults(sess))
            except Exception as e:  # noqa: BLE001
                logger.warning("minute_tick failed: %s", type(e).__name__)
            try:
                from app.services import whatsapp_po_delivery

                async with async_session_factory() as sess:
                    await whatsapp_po_delivery.send_due(sess)
            except Exception as e:  # noqa: BLE001
                logger.warning("order messages failed: %s", type(e).__name__)
            if shared_state.claim_job_run("waiting_alerts", 50):
                try:
                    from app.services import alert_rules

                    async with async_session_factory() as sess:
                        await alert_rules.send_waiting(sess)
                except Exception as e:  # noqa: BLE001
                    logger.warning("waiting alerts failed: %s", type(e).__name__)

        async def _nightly_backup_tick() -> None:
            """02:00 IST — JSON backup per business (staggered vs due_soon / evening)."""
            from app.models import Business
            from app.services.backup_ops import apply_retention, write_scheduled_backup
            from sqlalchemy import select as sa_select

            try:
                async with async_session_factory() as sess:
                    ids = list(
                        (await sess.execute(sa_select(Business.id))).scalars().all()
                    )
                    for bid in ids:
                        await write_scheduled_backup(sess, bid, run_type="scheduled")
                        await apply_retention(sess, bid)
                    from app.services.app_health import tidy

                    await tidy(sess)
                    logger.info("nightly_backup: processed %s businesses", len(ids))
            except Exception as e:  # noqa: BLE001
                logger.warning("nightly_backup failed: %s", e, exc_info=True)

        def _once(fn, name: str):
            async def _wrapped() -> None:
                if shared_state.claim_job_run(name, 600):
                    await fn()

            return _wrapped

        scheduler.add_job(
            _once(_due_soon_tick, "due_soon_scan"), "cron", hour=8, minute=0, id="due_soon_scan", replace_existing=True
        )
        scheduler.add_job(
            _daily_summary_tick,
            "cron",
            hour=8,
            minute=30,
            id="daily_summary",
            replace_existing=True,
        )
        scheduler.add_job(
            _once(_evening_physical_tick, "evening_physical_reminder"),
            "cron",
            hour=19,
            minute=30,
            id="evening_physical_reminder",
            replace_existing=True,
        )
        scheduler.add_job(
            _once(_db_keepalive_tick, "db_keepalive"),
            "interval",
            hours=48,
            id="db_keepalive",
            replace_existing=True,
        )
        scheduler.add_job(
            _once(_nightly_backup_tick, "nightly_backup"),
            "cron",
            hour=2,
            minute=0,
            id="nightly_backup",
            replace_existing=True,
        )
        scheduler.add_job(
            _once(_weekly_report_tick, "weekly_ai_report"),
            "cron",
            day_of_week="mon",
            hour=8,
            minute=45,
            id="weekly_ai_report",
            replace_existing=True,
        )
        scheduler.add_job(
            _once(_monthly_report_tick, "monthly_ai_report"),
            "cron",
            day=1,
            hour=9,
            minute=0,
            id="monthly_ai_report",
            replace_existing=True,
        )
        scheduler.add_job(_minute_tick, "interval", minutes=1, id="minute_tick", replace_existing=True, max_instances=1, coalesce=True)
        scheduler.start()
        logger.info("APScheduler: due_soon, evening, keepalive, nightly_backup registered")
    except Exception as e:  # noqa: BLE001
        logger.warning("APScheduler not started: %s", e)

    app.state.server_ready = True
    yield
    for task in (low_stock_task, idle_delivery_task):
        if task is not None:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
            except Exception:  # noqa: BLE001
                pass
    if scheduler is not None:
        try:
            scheduler.shutdown(wait=False)
        except Exception:  # noqa: BLE001
            pass
    await engine.dispose()


from app.services.realtime_events import publish_business_event  # noqa: E402
from app.services.realtime_write_events import event_for_write  # noqa: E402

app = FastAPI(title="Harisree Warehouse API", lifespan=lifespan)

# DEAD: routes not called by flutter_app/lib/core/api/hexa_api.dart — keep for admin/scripts;
# audit with `rg '@router\\.(get|post)' backend/app/routers` vs hexa_api method paths.


@app.middleware("http")
async def no_zero_character(request: Request, call_next):
    """A zero character in an address is never typed by a person, and Postgres cannot search for it."""
    if b"%00" in request.scope.get("query_string", b"") or b"%00" in (request.scope.get("raw_path") or b""):
        return _json_with_cors(request, status_code=422, content={"detail": "That address is not possible."})
    return await call_next(request)


@app.middleware("http")
async def cold_start_gate_middleware(request: Request, call_next):
    if getattr(request.app.state, "server_ready", True):
        return await call_next(request)
    path = request.url.path.rstrip("/") or "/"
    if path.endswith("/health") or path == "/health":
        return await call_next(request)
    return JSONResponse(
        status_code=503,
        content={"detail": "Server starting — retry shortly"},
        headers={"Retry-After": "2"},
    )


def _http_measurement_payload(
    *,
    request: Request,
    response,
    duration_ms: int,
    business_id: str,
    request_id: str,
    slow: bool,
    read_budget_exceeded: bool,
) -> dict[str, Any]:
    return {
        "event": "http_request",
        "method": request.method,
        "path": request.url.path,
        "status_code": response.status_code,
        "duration_ms": duration_ms,
        "business_id": business_id or None,
        "request_id": request_id or None,
        "slow": slow,
        "read_budget_exceeded": read_budget_exceeded,
    }


@app.middleware("http")
async def harisree_request_monitor_middleware(request: Request, call_next):
    cfg = get_settings()
    rid = ""
    if cfg.http_propagate_request_id:
        rid = request.headers.get("x-request-id", "").strip()
        if not rid:
            rid = str(uuid.uuid4())
        elif len(rid) > 96:
            rid = rid[:96]
        setattr(request.state, "request_id", rid)
    bid = ""
    mpath = _BUSINESS_ROUTE_PREFIX_RE.match(request.url.path)
    if mpath:
        bid = mpath.group(1)

    start = time.perf_counter()
    response = await call_next(request)
    ms = int((time.perf_counter() - start) * 1000)
    if cfg.http_propagate_request_id and rid:
        response.headers.setdefault("X-Request-Id", rid)
        response.headers["X-Process-Time-Ms"] = str(ms)
    response.headers.setdefault("X-Response-Time", f"{ms}ms")
    _apply_get_cache_control(request, response)

    slow_ms = getattr(cfg, "http_slow_request_warning_ms", None) or 0
    is_slow = slow_ms > 0 and ms >= slow_ms
    budget_ms = int(max(0.0, float(cfg.api_read_budget_seconds)) * 1000)
    path = request.url.path
    heavy_read = (
        budget_ms > 0
        and ms >= budget_ms
        and request.method == "GET"
        and (
            "/reports/" in path
            or path.rstrip("/").endswith("/catalog-items")
            or path.rstrip("/").endswith("/item-categories")
        )
    )
    log_json = (
        getattr(cfg, "http_access_log_all", False)
        or path.startswith("/v1/businesses")
        or is_slow
        or heavy_read
        or response.status_code >= 400
    )
    if log_json:
        logger.info(
            "HTTP_JSON %s",
            json.dumps(
                _http_measurement_payload(
                    request=request,
                    response=response,
                    duration_ms=ms,
                    business_id=bid,
                    request_id=rid,
                    slow=is_slow,
                    read_budget_exceeded=heavy_read,
                ),
                default=str,
            ),
        )
    if heavy_read:
        logger.warning(
            "READ_BUDGET_EXCEEDED %sms | budget_ms=%s | %s %s business_id=%s request_id=%s",
            ms,
            budget_ms,
            request.method,
            path,
            bid or "-",
            rid or "-",
        )
    if slow_ms > 0 and ms >= slow_ms:
        # #region agent log
        if ms >= 500 and path.startswith("/v1/"):
            agent_debug_log(
                hypothesis_id="H3",
                location="main.py:harisree_request_monitor_middleware",
                message="slow_http",
                data={
                    "method": request.method,
                    "path": path,
                    "ms": ms,
                    "status": response.status_code,
                },
            )
        # #endregion
        logger.warning(
            "SLOW_HTTP %sms | %s %s status=%s business_id=%s request_id=%s",
            ms,
            request.method,
            request.url.path,
            response.status_code,
            bid or "-",
            rid or "-",
        )
    if response.status_code >= 500:
        logger.error(
            "HTTP %s | %sms | %s %s business_id=%s request_id=%s",
            response.status_code,
            ms,
            request.method,
            request.url.path,
            bid or "-",
            rid or "-",
        )
    elif response.status_code >= 400:
        logger.warning(
            "HTTP %s | %sms | %s %s business_id=%s request_id=%s",
            response.status_code,
            ms,
            request.method,
            request.url.path,
            bid or "-",
            rid or "-",
        )
    elif ms > 3000:
        logger.warning(
            "VERY_SLOW_HTTP %sms | %s %s business_id=%s request_id=%s",
            ms,
            request.method,
            request.url.path,
            bid or "-",
            rid or "-",
        )
    return response


@app.middleware("http")
async def announce_catalog_contact_writes(request: Request, call_next):
    """After a successful item/category/supplier/broker write, tell other open sessions."""
    response = await call_next(request)
    if 200 <= response.status_code < 300:
        ev = event_for_write(request.method, request.url.path)
        if ev is not None:
            try:
                publish_business_event(ev.business_id, ev.type, {"entity": ev.entity})
            except Exception:  # noqa: BLE001 - realtime is best-effort, never fail the write
                pass
    return response


_NO_READ_CACHE_BUMP_RE = re.compile(
    r"^/v1/businesses/[^/]+/(?:notifications|push|realtime|trade-purchases/draft|agent/chats)(?:/|$)"
)


@app.middleware("http")
async def bump_read_caches_after_business_write(request: Request, call_next):
    """After ANY successful write under /v1/businesses/{id}/, drop that business's read caches.

    Stock, Home, Reports and the owner dashboard are served from per-business TTL caches keyed by a
    generation counter. Individual write paths bump it from inside the service (before the commit, so
    a read racing the commit can re-cache the old rows under the new generation) and several writes
    (stock audits, sales, suppliers, categories, variants, damage reports, ...) never bumped it at all.
    This runs after the handler returned, i.e. after its commit, so nothing is cached stale afterwards.
    """
    response = await call_next(request)
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and response.status_code < 400:
        m = _BUSINESS_ROUTE_PREFIX_RE.match(request.url.path)
        if m and not _NO_READ_CACHE_BUMP_RE.match(request.url.path):
            try:
                from app.read_cache_generation import bump_trade_read_caches_for_business

                bump_trade_read_caches_for_business(uuid.UUID(m.group(1)))
            except Exception:  # noqa: BLE001 - cache bump must never fail a committed write
                logger.warning("read cache bump failed", exc_info=True)
    return response


@app.middleware("http")
async def app_requested_with_guard(request: Request, call_next):
    """Lightweight CSRF hardening for browser-origin state-changing requests."""
    method = request.method.upper()
    if method not in {"GET", "HEAD", "OPTIONS"}:
        path = request.url.path
        exempt = (
            path.startswith("/internal/")
            or path.startswith("/health")
            or path.startswith("/static/")
            or path.startswith("/v1/auth/")
            or path.startswith("/v1/client-errors")
            or path.startswith("/public/")
            # AI tools: no cookies here, the key is in the message itself, and /mcp checks the web page on its own
            or path in ("/mcp", "/oauth/register", "/oauth/token")
        )
        origin = request.headers.get("origin", "").strip()
        referer = request.headers.get("referer", "").strip()
        browser_like = bool(origin or referer)
        if browser_like and not exempt:
            xrw = request.headers.get("x-requested-with", "").strip().lower()
            if xrw != "harisree-app":
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Missing required app request header"},
                )
    return await call_next(request)


_backend_root = Path(__file__).resolve().parent.parent
_static_root = _backend_root / "static"
_static_root.mkdir(exist_ok=True)
(_static_root / "branding").mkdir(exist_ok=True)
app.mount("/static", StaticFiles(directory=str(_static_root)), name="static")

settings = get_settings()
# Browsers reject Access-Control-Allow-Origin: * together with credentialed requests.
# Flutter web (localhost / 127.0.0.1) needs explicit origins when using Authorization headers.
# If CORS_ORIGINS is set but omits Flutter web (e.g. only :5173), the browser hides response bodies
# from JS — Dio looks like "network error" while DevTools may still show 4xx/5xx.
_DEFAULT_LOCAL_CORS_ORIGINS = [
    "http://localhost:8080",
    "http://127.0.0.1:8080",
    "http://localhost:8082",
    "http://127.0.0.1:8082",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5174",
    "http://localhost:5175",
    "http://127.0.0.1:5175",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:8081",
    "http://127.0.0.1:8081",
    "http://localhost:8090",
    "http://127.0.0.1:8090",
    "http://localhost:8091",
    "http://127.0.0.1:8091",
    "http://localhost:8092",
    "http://127.0.0.1:8092",
]
_origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
# Harisree production web (Vercel). Canonical spelling is assiastant; assistant is a common bookmark typo.
_PROD_WEB_ORIGINS = (
    "https://purchase-assiastant.vercel.app",
    "https://purchase-assistant.vercel.app",
)
# Merge prod Vercel hosts to ensure CORS works in production.
_seen_prod = set(_origins)
for _web in _PROD_WEB_ORIGINS:
    if _web not in _seen_prod:
        _origins.append(_web)
        _seen_prod.add(_web)
logger.info("CORS origins (%d): %s", len(_origins), _origins)
if not _origins:
    _origins = list(_DEFAULT_LOCAL_CORS_ORIGINS)
elif settings.app_env.lower() == "development":
    _seen = set(_origins)
    for _o in _DEFAULT_LOCAL_CORS_ORIGINS:
        if _o not in _seen:
            _origins.append(_o)
            _seen.add(_o)
_cors_kwargs = dict(
    allow_origins=_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
_cors_origin_regex: str | None = None
# Flutter web `flutter run -d chrome` often picks a random port; listing every port in CORS_ORIGINS is impractical.
# In development only, allow any http(s) localhost / 127.0.0.1 origin. Production must set explicit CORS_ORIGINS.
if settings.app_env.lower() == "development":
    # Flutter web may be served as http://[::1]:PORT on some systems — include IPv6 loopback.
    _cors_origin_regex = r"https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$"
    _cors_kwargs["allow_origin_regex"] = _cors_origin_regex


def _cors_origin_allowed(origin: str) -> bool:
    if not origin:
        return False
    if origin in _origins:
        return True
    if _cors_origin_regex:
        return bool(re.fullmatch(_cors_origin_regex, origin))
    return False


def apply_cors_headers(request: Request, response):
    """Attach CORS headers when Origin is allowed and the response lacks them."""
    origin = request.headers.get("origin", "").strip()
    if not origin or not _cors_origin_allowed(origin):
        return response
    existing = {k.lower() for k in response.headers}
    if "access-control-allow-origin" not in existing:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Credentials"] = "true"
        vary = response.headers.get("Vary", "")
        if "Origin" not in vary:
            response.headers["Vary"] = f"{vary}, Origin".strip(", ")
    if request.method == "OPTIONS":
        if "access-control-allow-methods" not in existing:
            response.headers["Access-Control-Allow-Methods"] = (
                "DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT"
            )
        if "access-control-allow-headers" not in existing:
            req_headers = request.headers.get(
                "access-control-request-headers", "authorization,content-type"
            )
            response.headers["Access-Control-Allow-Headers"] = req_headers
    return response


def _json_with_cors(
    request: Request,
    *,
    status_code: int,
    content: dict[str, Any] | list[Any],
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    response = JSONResponse(status_code=status_code, content=content, headers=headers or {})
    return apply_cors_headers(request, response)


class EnsureCORSMiddleware(BaseHTTPMiddleware):
    """Outermost safety net: uncaught exceptions and error responses still get CORS.

    Browsers hide failed preflight/GET bodies without Access-Control-Allow-Origin; Flutter
    web then logs generic XMLHttpRequest/CORS errors and Riverpod providers retry-loop.
    """

    def __init__(
        self,
        app,
        *,
        allow_origins: list[str],
        allow_origin_regex: str | None = None,
    ):
        super().__init__(app)
        self._allow_origins = allow_origins
        self._origin_re = (
            re.compile(allow_origin_regex) if allow_origin_regex else None
        )

    def _origin_allowed(self, origin: str) -> bool:
        if origin in self._allow_origins:
            return True
        return bool(self._origin_re and self._origin_re.fullmatch(origin))

    async def dispatch(self, request: Request, call_next):
        try:
            response = await call_next(request)
        except Exception:
            logger.exception(
                "Unhandled before response | %s %s",
                request.method,
                request.url.path,
            )
            response = JSONResponse(
                status_code=500,
                content={"error": "SERVER_TEMPORARY_ISSUE"},
            )
        origin = request.headers.get("origin", "").strip()
        if not origin or not self._origin_allowed(origin):
            return response
        existing = {k.lower() for k in response.headers}
        if "access-control-allow-origin" not in existing:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Access-Control-Allow-Credentials"] = "true"
            vary = response.headers.get("Vary", "")
            if "Origin" not in vary:
                response.headers["Vary"] = f"{vary}, Origin".strip(", ")
        if request.method == "OPTIONS":
            if "access-control-allow-methods" not in existing:
                response.headers["Access-Control-Allow-Methods"] = (
                    "DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT"
                )
            if "access-control-allow-headers" not in existing:
                req_headers = request.headers.get(
                    "access-control-request-headers", "authorization,content-type"
                )
                response.headers["Access-Control-Allow-Headers"] = req_headers
        return response


app.add_middleware(CORSMiddleware, **_cors_kwargs)

if settings.trusted_hosts:
    hosts = [h.strip() for h in settings.trusted_hosts.split(",") if h.strip()]
    if hosts:
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=hosts)

@app.middleware("http")
async def conditional_get_etag(request: Request, call_next):
    """ETag/304 for every JSON GET under /v1 that does not set its own ETag (lists, details).

    Computed on the uncompressed body (this middleware sits inside GZip), so a repeat
    request with If-None-Match costs headers only. Streams (NDJSON/SSE/files) are untouched.
    """
    response = await call_next(request)
    if (
        request.method != "GET"
        or response.status_code != 200
        or "etag" in response.headers
        or not request.url.path.startswith("/v1/")
        or not response.headers.get("content-type", "").startswith("application/json")
    ):
        return response
    from app.http_etag import payload_etag

    body = b"".join([chunk async for chunk in response.body_iterator])
    etag = payload_etag(body)
    keep = {
        k: v
        for k, v in response.headers.items()
        if k.lower() not in ("content-length", "content-encoding")
    }
    keep["ETag"] = etag
    if not any(k.lower() == "cache-control" for k in keep):
        keep["Cache-Control"] = "private, no-cache"
    if request.headers.get("if-none-match") == etag:
        keep.pop("content-type", None)
        return Response(status_code=304, headers=keep)
    return Response(content=body, status_code=200, headers=keep)


app.add_middleware(GZipMiddleware, minimum_size=500)

app.add_middleware(
    EnsureCORSMiddleware,
    allow_origins=_origins,
    allow_origin_regex=_cors_origin_regex,
)

app.include_router(health.router)
app.include_router(client_errors.router)
app.include_router(app_health.router)
app.include_router(auth.router)
app.include_router(me.router)
app.include_router(exports.router)
app.include_router(owner_ops.credentials_router)
app.include_router(owner_ops.staff_router)
app.include_router(owner_ops.owner_router)
app.include_router(trade_purchases.router)
app.include_router(damage_reports.router)
app.include_router(reports_trade.router)
app.include_router(report_views.router)
app.include_router(search.router)
app.include_router(agent_tools.router)
app.include_router(agent_live.router)
app.include_router(agent_waiting.router)
app.include_router(agent_chats.router)
app.include_router(learning.router)
app.include_router(ai_setup.router)
app.include_router(mcp.router)
app.include_router(oauth.router)
app.include_router(oauth.owner_router)
app.include_router(catalog.router)
app.include_router(contacts.router)
app.include_router(media.router)  # /media/ocr only; needs no S3
app.include_router(public_items.router)
app.include_router(realtime.router)
app.include_router(notifications.router)
app.include_router(stock_audits.router)
app.include_router(stock.router)
app.include_router(operations.router)
app.include_router(push.router)
app.include_router(connections.router)
app.include_router(connections.meta)
app.include_router(sales.router)
app.include_router(users.router)
app.include_router(users.activity_router)


_FAILSAFE_GET_TRADE_LIST = re.compile(r"^/v1/businesses/[^/]+/trade-purchases$")
_FAILSAFE_GET_DASHBOARD = re.compile(r"^/v1/businesses/[^/]+/dashboard$")
_FAILSAFE_GET_TRADE_SNAPSHOT = re.compile(r"^/v1/businesses/[^/]+/reports/trade-dashboard-snapshot$")
_FAILSAFE_GET_HOME_OVERVIEW = re.compile(r"^/v1/businesses/[^/]+/reports/home-overview$")
_FAILSAFE_GET_TRADE_SUMMARY = re.compile(r"^/v1/businesses/[^/]+/reports/trade-summary$")


def _block_db_empty_shape_paths(path: str) -> bool:
    """Avoid synthetic empty payloads for auth, membership, admin, health."""
    return (
        path.startswith("/v1/auth/")
        or path.startswith("/v1/me")
        or path.startswith("/v1/admin")
        or path in ("/health", "/openapi.json")
    )


def _empty_trade_dashboard_snapshot_payload(request: Request) -> dict[str, Any]:
    q = request.query_params
    return {
        "from": q.get("from") or "",
        "to": q.get("to") or "",
        "summary": {
            "deals": 0,
            "total_purchase": 0.0,
            "total_landing": 0.0,
            "total_selling": 0.0,
            "total_profit": 0.0,
            "profit_percent": None,
            "total_qty": 0.0,
        },
        "unit_totals": {
            "total_kg": 0.0,
            "total_bags": 0.0,
            "total_boxes": 0.0,
            "total_tins": 0.0,
        },
        "categories": [],
        "subcategories": [],
        "item_slices": [],
        "suppliers": [],
        "recommendations": [],
        "consistency": {"portfolio_score": None},
    }


def _get_db_failsafe_body(request: Request) -> dict[str, Any] | list[Any] | None:
    path = request.url.path
    if _FAILSAFE_GET_TRADE_LIST.match(path):
        return []
    if _FAILSAFE_GET_DASHBOARD.match(path):
        return {
            "month": "service-unavailable",
            "total_purchase": 0.0,
            "total_paid": 0.0,
            "pending": 0.0,
            "total_profit": 0.0,
            "purchase_count": 0,
            "categories": [],
            "items": [],
        }
    if _FAILSAFE_GET_TRADE_SNAPSHOT.match(path):
        return _empty_trade_dashboard_snapshot_payload(request)
    if _FAILSAFE_GET_HOME_OVERVIEW.match(path):
        return _empty_trade_dashboard_snapshot_payload(request)
    if _FAILSAFE_GET_TRADE_SUMMARY.match(path):
        return {
            "deals": 0,
            "total_purchase": 0.0,
            "total_qty": 0.0,
            "avg_cost": 0.0,
            "unit_totals": {
                "total_kg": 0.0,
                "total_bags": 0.0,
                "total_boxes": 0.0,
                "total_tins": 0.0,
            },
        }
    return None


def _value_does_not_fit(exc: SQLAlchemyError) -> bool:
    """Postgres refused the value itself (too big, a zero character, year 0). Codes 22xxx; asyncpg raises DataError before it even asks."""
    e: BaseException | None = getattr(exc, "orig", None)
    while e is not None:
        if str(getattr(e, "sqlstate", None) or "").startswith("22") or type(e).__name__ == "DataError":
            return True
        e = e.__cause__
    return False


@app.exception_handler(SQLAlchemyError)
async def sqlalchemy_exception_handler(request: Request, exc: SQLAlchemyError):
    hdrs = {"X-Database-Unavailable": "1"}
    cfg = get_settings()
    path = request.url.path

    if isinstance(exc, IntegrityError):
        logger.warning(
            "SQLAlchemy IntegrityError | %s %s",
            request.method,
            path,
            exc_info=True,
        )
        return _json_with_cors(
            request, status_code=409, content={"detail": "integrity_error"}
        )

    if _value_does_not_fit(exc):
        logger.warning("Value does not fit | %s %s", request.method, path)
        return _json_with_cors(request, status_code=422, content={"detail": "A number, a date or a word is not possible here."})

    if isinstance(exc, ProgrammingError):
        logger.exception(
            "SQLAlchemy ProgrammingError | %s %s",
            request.method,
            path,
        )
        return _json_with_cors(
            request,
            status_code=500,
            content={"error": "SERVER_TEMPORARY_ISSUE"},
        )

    if not is_sa_infrastructure_failure(exc):
        logger.exception(
            "SQLAlchemy logical error | %s %s",
            request.method,
            path,
        )
        return _json_with_cors(
            request,
            status_code=500,
            content={"error": "SERVER_TEMPORARY_ISSUE"},
        )

    logger.warning(
        "SQLAlchemy infrastructure | %s | %s %s",
        type(exc).__name__,
        request.method,
        path,
        exc_info=True,
    )
    payload = {"detail": "database_unavailable", "error": "SERVER_TEMPORARY_ISSUE"}
    if request.method != "GET":
        return _json_with_cors(request, status_code=503, content=payload, headers=hdrs)
    if cfg.database_get_read_failsafe and not _block_db_empty_shape_paths(path):
        fb = _get_db_failsafe_body(request)
        if fb is not None:
            # 200 + X-Database-Unavailable: clients treat body as normal JSON (empty list /
            # zeroed dashboard) while still surfacing degraded mode from the header.
            return _json_with_cors(request, status_code=200, content=fb, headers=hdrs)
    return _json_with_cors(request, status_code=503, content=payload, headers=hdrs)


_SENSITIVE_FIELD_MARKERS = ("password", "secret", "token", "cred", "api_key", "apikey")


def _is_sensitive_key(key: Any) -> bool:
    k = str(key).lower()
    return any(marker in k for marker in _SENSITIVE_FIELD_MARKERS)


def _sanitize_error_input(val: Any) -> Any:
    if isinstance(val, dict):
        return {
            k: ("[REDACTED]" if _is_sensitive_key(k) else _sanitize_error_input(v))
            for k, v in val.items()
        }
    if isinstance(val, list):
        return [_sanitize_error_input(v) for v in val]
    return val


def _sanitize_validation_errors(errors: Any) -> Any:
    if not isinstance(errors, list):
        return errors
    sanitized = []
    for err in errors:
        if not isinstance(err, dict):
            sanitized.append(err)
            continue
        item = dict(err)
        loc = item.get("loc", ())
        if any(_is_sensitive_key(part) for part in loc):
            item.pop("input", None)
        elif "input" in item:
            item["input"] = _sanitize_error_input(item["input"])
        sanitized.append(item)
    return sanitized


@app.exception_handler(RequestValidationError)
async def request_validation_exception_handler(request: Request, exc: RequestValidationError):
    return _json_with_cors(
        request,
        status_code=422,
        content={"detail": _sanitize_validation_errors(jsonable_encoder(exc.errors()))},
    )


@app.exception_handler(OverflowError)
async def too_big_exception_handler(request: Request, exc: OverflowError):
    """A number or a date outside of what can be stored (year 1, a 20-digit page): the request is wrong, not the server."""
    return _json_with_cors(request, status_code=422, content={"detail": "A number or a date is out of range."})


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    """Never leak tracebacks / SQL to clients — full detail stays in logs."""
    if isinstance(exc, RequestValidationError):
        return _json_with_cors(
            request,
            status_code=422,
            content={"detail": _sanitize_validation_errors(jsonable_encoder(exc.errors()))},
        )
    if isinstance(exc, StarletteHTTPException):
        detail = exc.detail
        payload: dict
        if isinstance(detail, dict):
            payload = dict(detail)
        else:
            payload = {"detail": detail}
        return _json_with_cors(request, status_code=exc.status_code, content=payload)
    logger.exception(
        "Unhandled | %s %s",
        request.method,
        request.url.path,
    )
    return _json_with_cors(
        request,
        status_code=500,
        content={"error": "SERVER_TEMPORARY_ISSUE"},
    )
