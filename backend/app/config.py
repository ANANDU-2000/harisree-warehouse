import os
from functools import lru_cache

from pydantic import AliasChoices, Field
from pydantic_settings import (
    BaseSettings,
    PydanticBaseSettingsSource,
    SettingsConfigDict,
)


class Settings(BaseSettings):
    """Runtime configuration. Environment variable names match [.env.example](../../.env.example)."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        """Prefer `backend/.env` for local dev; process env always wins over `.env` (last source)."""
        if os.environ.get("APP_ENV", "").lower() == "test":
            # Under pytest, `conftest.py` sets env vars (DATABASE_URL, HEXA_USE_SQLITE, …)
            # that MUST beat the developer's `backend/.env` — otherwise tests run against
            # the real dev DB and fail with mysterious schema mismatches.
            return (
                init_settings,
                env_settings,
                dotenv_settings,
                file_secret_settings,
            )
        return (
            init_settings,
            dotenv_settings,
            env_settings,
            file_secret_settings,
        )

    app_env: str = "development"
    # Number of reverse proxies in front of the API (Render = 1). X-Forwarded-For is
    # only trusted this many hops from the right. None = 1 in production, else 0.
    trusted_proxy_count: int | None = None
    app_name: str = "hexa-purchase-assistant"
    app_url: str = "http://localhost:8000"
    admin_url: str = "http://localhost:5173"

    def public_item_url(self, token: str | None) -> str | None:
        """Address printed in label QR codes. None until APP_URL is a real address: a printed localhost link never opens."""
        base = self.app_url.rstrip("/")
        if not token or not base.startswith("https://") or "://localhost" in base or "://127." in base:
            return None
        return f"{base}/item/{token}"

    cors_origins: str = (
        "http://localhost:5173,http://127.0.0.1:5173,"
        "http://localhost:5174,http://127.0.0.1:5174,"
        "http://localhost:5175,http://127.0.0.1:5175,"
        "http://localhost:3000,http://127.0.0.1:3000,"
        "http://localhost:8080,http://127.0.0.1:8080,"
        "http://localhost:8081,http://127.0.0.1:8081,"
        "http://localhost:8082,http://127.0.0.1:8082,"
        "http://localhost:8090,http://127.0.0.1:8090,"
        "http://localhost:8091,http://127.0.0.1:8091,"
        "http://localhost:8092,http://127.0.0.1:8092"
    )

    # Local dev without Postgres: sqlite+aiosqlite:///./hexa_dev.db (file created next to cwd when running uvicorn from backend/)
    database_url: str = "postgresql+asyncpg://user:password@localhost:5432/hexa"
    # Enable SSL for Postgres connection (for cross-network or cloud-hosted DB). False for local/inner-network.
    database_ssl: bool = False
    # Async SQLAlchemy QueuePool knobs (PostgreSQL only; SQLite ignores).
    database_pool_size: int = Field(
        default=10,
        validation_alias=AliasChoices("DATABASE_POOL_SIZE", "DB_POOL_SIZE"),
    )
    database_pool_max_overflow: int = Field(
        default=15,
        validation_alias=AliasChoices("DATABASE_MAX_OVERFLOW", "DB_MAX_OVERFLOW"),
    )
    database_pool_timeout_seconds: int = Field(
        default=15,
        validation_alias=AliasChoices("DATABASE_POOL_TIMEOUT", "DB_POOL_TIMEOUT"),
    )
    database_pool_recycle_seconds: int = 300
    # asyncpg statement timeout per executed command (seconds). 0 disables.
    database_command_timeout_seconds: float = Field(
        default=45.0,
        validation_alias=AliasChoices("DATABASE_COMMAND_TIMEOUT", "DB_CMD_TIMEOUT"),
    )
    # Initial connect handshake timeout already used in database.py connect_args timeout (legacy).
    database_connect_timeout_seconds: float = Field(
        default=15.0,
        validation_alias=AliasChoices("DATABASE_CONNECT_TIMEOUT", "DB_CONNECT_TIMEOUT"),
    )
    # Emit WARNING when a SQL round-trip exceeds this many ms on sync mirror engine. 0 disables.
    database_slow_query_log_ms: int = 100
    # GET-only degradation: SQLAlchemy may use default empty JSON for catastrophic reads (middleware).
    database_get_read_failsafe: bool = True
    # asyncio wait_for cap for curated heavy GET aggregates (snapshot, home-overview, month dashboard).
    # 0 disables. Mutations rely on database_command_timeout_seconds instead.
    api_read_budget_seconds: float = 8.0

    # Log WARNING when HTTP round-trip exceeds this many ms (all routes). 0 disables slow-request WARN.
    http_slow_request_warning_ms: int = 500
    # Echo X-Request-Id through responses (reuse client-supplied UUID or allocate one).
    http_propagate_request_id: bool = True
    # Structured HTTP_JSON on every request (keep false in production).
    http_access_log_all: bool = False

    redis_url: str | None = "redis://localhost:6379/0"
    # "memory" (default, per process) or "redis" (shared across workers; falls back to memory if unreachable).
    rate_limit_backend: str = "memory"
    # "memory" (default, SSE events stay in this process) or "redis" (events fan out across workers via pub/sub).
    realtime_backend: str = "memory"

    # In-process read cache TTLs (seconds). Redis URL is optional/future; app_cache is in-process.
    cache_ttl_stock_list: int = Field(
        default=30,
        validation_alias=AliasChoices("CACHE_TTL_STOCK_LIST"),
    )
    cache_ttl_home_dashboard: int = Field(
        default=60,
        validation_alias=AliasChoices("CACHE_TTL_HOME_DASHBOARD"),
    )
    cache_ttl_catalog_items: int = Field(
        default=120,
        validation_alias=AliasChoices("CACHE_TTL_CATALOG_ITEMS"),
    )
    cache_ttl_purchase_list: int = Field(
        default=30,
        validation_alias=AliasChoices("CACHE_TTL_PURCHASE_LIST"),
    )
    cache_ttl_stock_shell: int = Field(
        default=30,
        validation_alias=AliasChoices("CACHE_TTL_STOCK_SHELL"),
    )

    jwt_secret: str = "change-me-min-32-chars-dev-only"
    jwt_refresh_secret: str = "change-me-min-32-chars-refresh-dev"
    # Web Push (VAPID). Generate once on the server; keep out of git. Empty = push disabled.
    vapid_private_key: str = ""
    vapid_public_key: str = ""
    vapid_subject: str = "mailto:admin@example.com"
    jwt_access_ttl_minutes: int = 15
    jwt_refresh_ttl_days: int = 30
    # Optional Fernet material for provider_credentials; defaults to hash(jwt_secret).
    credential_encryption_key: str | None = None

    dev_return_otp: bool = True
    dev_otp_code: str = "000000"

    otp_provider: str = "twilio"
    otp_api_key: str | None = None
    otp_sender_id: str = "HEXA"
    otp_requests_per_minute_per_ip: int = 10

    superadmin_bootstrap_phone: str | None = None  # legacy; prefer SUPERADMIN_BOOTSTRAP_EMAIL
    superadmin_bootstrap_email: str | None = None
    allow_public_registration: bool = Field(
        default=False,
        validation_alias=AliasChoices("ALLOW_PUBLIC_REGISTRATION"),
    )

    # Comma-separated OAuth 2.0 client IDs whose ID tokens we accept (usually one Web client used as serverClientId in Flutter).
    google_oauth_client_ids: str = ""

    # Legacy BSP fields — super-admin platform integration / forks.
    dialog360_api_key: str | None = None
    dialog360_base_url: str = "https://waba-v2.360dialog.io"
    dialog360_phone_number_id: str | None = None
    dialog360_webhook_secret: str | None = None
    dialog360_template_namespace: str | None = None

    openai_api_key: str | None = None
    openai_model_parse: str = Field(
        default="gpt-4.1-mini",
        validation_alias=AliasChoices("OPENAI_MODEL_PARSE", "OPENAI_MODEL"),
    )
    openai_model_summary: str = "gpt-4.1-mini"
    openai_timeout_ms: int = Field(default=60000, ge=1000, le=180000)
    enable_vision: bool = True
    enable_ai_extraction: bool = True
    # stub | openai | groq | gemini | openrouter — intent extraction uses matching key (env or platform_integration DB).
    ai_provider: str = "stub"
    groq_model: str = "openai/gpt-oss-120b"
    gemini_model: str = "gemini-3.5-flash-lite"
    photo_model: str = "gemini-3.6-flash"  # reads notebook and bill photos; gemini_model is used when it cannot be reached
    groq_api_key: str | None = None
    google_ai_api_key: str | None = None
    live_voice_model: str = "gemini-4-live"  # empty = live voice off; the app then records and sends
    live_voice_name: str = "Aoede"
    live_voice_minutes_per_day: int = Field(default=30, ge=0, le=600)  # per person
    openrouter_api_key: str | None = None
    openrouter_model: str = "openai/gpt-4.1-mini"
    ocr_provider: str = "google_vision"
    ocr_api_key: str | None = None
    stt_provider: str = "openai_whisper"
    stt_api_key: str | None = None
    # App update info served at GET /health/app-version (H4). Set on the host, not in git.
    # IANA name of the timezone the business works in; period/day filters use its midnights.
    business_timezone: str = "Asia/Kolkata"
    app_latest_version: str = "0.1.4"
    app_min_supported_version: str = "0.0.0"
    app_android_apk_url: str | None = None
    sarvam_api_key: str | None = None  # Malayalam STT/TTS for the voice assistant (F3)

    s3_bucket: str | None = None
    s3_region: str = "ap-south-1"
    s3_access_key: str | None = None
    s3_secret_key: str | None = None
    s3_endpoint: str | None = None

    razorpay_key_id: str | None = None
    razorpay_key_secret: str | None = None
    razorpay_webhook_secret: str | None = None
    plan_basic_price_inr: int = 49900
    plan_pro_price_inr: int = 99900
    plan_premium_price_inr: int = 199900
    # When true, subscription routes check BusinessSubscription (grandfather: no row = allowed).
    billing_enforce: bool = False
    # Default bundle pricing hints (paise): base cloud (admin can override per business).
    billing_cloud_infra_paise: int = 230_000  # ₹2,300 (paise)

    sentry_dsn: str | None = None
    log_level: str = "INFO"
    metrics_token: str | None = None
    # Optional static Bearer for admin API + admin_web (machine auth). Prefer long random values in production.
    admin_api_token: str | None = None
    # Internal admin SPA login (POST /v1/admin/login). Plaintext — use only on trusted networks.
    admin_email: str | None = None
    admin_password: str | None = None

    enable_ai: bool = True
    # When true, skip OpenRouter Tier 1 and use Gemini→Groq→OpenAI only.
    ai_force_tier2_only: bool = False
    enable_ocr: bool = False
    # Optional Meta WhatsApp Cloud phone_number_id for PO delivery (key from credentials).
    whatsapp_phone_number_id: str | None = None
    enable_whatsapp_po_delivery: bool = True

    enable_voice: bool = False
    enable_realtime: bool = True

    trusted_hosts: str | None = None
    # Optional: override seed JSON location (default: <repo>/data/files, else backend/scripts/data).
    # Same as env SEED_DATA_DIR. Used by POST /v1/me/bootstrap-workspace and seed scripts.
    seed_data_dir: str | None = None

    def google_oauth_client_id_list(self) -> list[str]:
        return [x.strip() for x in self.google_oauth_client_ids.split(",") if x.strip()]

    def validate_production_safety(self) -> None:
        """Call on startup when app_env is production."""
        if self.app_env.lower() != "production":
            return
        if self.dev_return_otp:
            raise RuntimeError("DEV_RETURN_OTP must be false in production")
        if "change-me" in self.jwt_secret.lower() or "change-me" in self.jwt_refresh_secret.lower():
            raise RuntimeError("JWT secrets must be changed in production")
        if len(self.jwt_secret) < 32 or len(self.jwt_refresh_secret) < 32:
            raise RuntimeError("JWT secrets must be at least 32 characters in production")
        # SSL is enabled/disabled per environment; no production guard needed.


@lru_cache
def get_settings() -> Settings:
    return Settings()
