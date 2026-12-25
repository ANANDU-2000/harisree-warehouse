import logging
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import delete, or_, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.database import get_db
from app.middleware.rate_limit import SlidingWindowLimiter, client_ip
from app.models import Business, Membership, User
from app.models.used_refresh_token import UsedRefreshToken
from app.models.user_session import UserSession
from app.services.staff_audit import log_staff_login_if_applicable
from app.models.password_reset import PasswordResetToken, hash_reset_token, new_reset_token_raw
from app.schemas.auth import (
    ForgotPasswordRequest,
    GoogleAuthRequest,
    LoginRequest,
    RefreshRequest,
    RegisterRequest,
    ResetPasswordRequest,
    TokenPair,
)
from app.services.auth_login import resolve_user_by_email
from app.services.google_oauth import verify_google_id_token_async
from app.services.jwt_tokens import create_access_token, create_refresh_token, decode_refresh_token
from app.services.passwords import hash_password, verify_password

router = APIRouter(prefix="/v1/auth", tags=["auth"])
logger = logging.getLogger(__name__)

_LOGIN_IP_LIMITER = SlidingWindowLimiter(max_requests=20, window_seconds=60.0)
_FORGOT_IP_LIMITER = SlidingWindowLimiter(max_requests=10, window_seconds=60.0)
_FORGOT_EMAIL_LIMITER = SlidingWindowLimiter(max_requests=5, window_seconds=3600.0)


def _client_ip(request: Request) -> str:
    return client_ip(request)


def _enforce_limiter(limiter: SlidingWindowLimiter, key: str) -> None:
    if not limiter.allow(key):
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many attempts. Please try again shortly.",
        )

def _username_from_google(email: str, sub: str) -> str:
    local = email.split("@", 1)[0].lower()
    s = re.sub(r"[^a-z0-9_]", "_", local)
    s = re.sub(r"_+", "_", s).strip("_")
    tail = re.sub(r"[^a-z0-9_]", "", sub)[-8:]
    combined = f"{s}_{tail}" if s else f"g_{tail}"
    return combined[:64]


async def _allocate_username(db: AsyncSession, email: str, sub: str) -> str:
    base = _username_from_google(email, sub)
    check = await db.execute(select(User.id).where(User.username == base))
    if not check.first():
        return base
    suffix = uuid.uuid4().hex[:8]
    return f"{base[: 64 - len(suffix) - 1]}_{suffix}"[:64]


@router.post("/register", response_model=TokenPair)
async def register(
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
    body: RegisterRequest,
):
    if not settings.allow_public_registration:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Self-registration is disabled. Ask your workspace owner to create "
                "your account from Settings → Users."
            ),
        )

    ex = await db.execute(
        select(User.id).where(or_(User.email == body.email, User.username == body.username))
    )
    if ex.first():
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail="An account with this email or username already exists",
        )

    try:
        pwd_hash = hash_password(body.password)
    except ValueError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(e)) from e
    user = User(
        email=body.email,
        username=body.username,
        password_hash=pwd_hash,
        phone=None,
        name=body.name,
    )
    if settings.superadmin_bootstrap_email and body.email == settings.superadmin_bootstrap_email.strip().lower():
        user.is_super_admin = True

    db.add(user)
    await db.flush()

    biz = Business(name="Harisree workspace")
    db.add(biz)
    await db.flush()
    db.add(Membership(user_id=user.id, business_id=biz.id, role="owner"))

    await db.commit()
    await db.refresh(user)

    access = create_access_token(
        user.id,
        settings,
        token_version=int(getattr(user, "token_version", 0) or 0),
    )
    refresh = create_refresh_token(
        user.id,
        settings,
        token_version=int(getattr(user, "token_version", 0) or 0),
    )
    return TokenPair(
        access_token=access,
        refresh_token=refresh,
        expires_in=settings.jwt_access_ttl_minutes * 60,
    )


@router.post("/forgot-password")
async def forgot_password(
    body: ForgotPasswordRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
):
    """Create a one-time reset token. Email delivery is not wired in production yet.

    Production response still looks identical whether the account exists (enumeration-safe)
    and tells users to ask the business owner to reset via Settings → Users.
    """
    ip = _client_ip(request)
    _enforce_limiter(_FORGOT_IP_LIMITER, f"forgot-ip:{ip}")
    email_key = (body.email or "").strip().lower()
    if email_key:
        _enforce_limiter(_FORGOT_EMAIL_LIMITER, f"forgot-email:{email_key}")
    env = (settings.app_env or "").lower()
    is_dev = env in ("development", "dev", "test")
    # AUTH-H2: no transactional email in prod — owner reset is the supported path.
    same: dict = {
        "ok": True,
        "message": (
            "If an account exists for that email, ask your business owner to reset "
            "the password in Settings → Users. Email reset is not enabled yet."
            if not is_dev
            else "If an account exists for that email, you will receive reset instructions."
        ),
        "email_delivery": False,
    }
    r = await db.execute(select(User).where(User.email == body.email))
    user = r.scalar_one_or_none()
    if not user or not user.password_hash:
        return same
    await db.execute(delete(PasswordResetToken).where(PasswordResetToken.user_id == user.id))
    raw = new_reset_token_raw()
    th = hash_reset_token(raw)
    exp = datetime.now(timezone.utc) + timedelta(hours=1)
    db.add(
        PasswordResetToken(
            user_id=user.id,
            token_hash=th,
            expires_at=exp,
        )
    )
    await db.commit()
    logger.info(
        "Password reset token created for user_id=%s email_delivery=false",
        user.id,
    )
    if is_dev:
        same["dev_reset_token"] = raw
    return same


@router.post("/reset-password")
async def reset_password_with_token(
    body: ResetPasswordRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    th = hash_reset_token(body.token.strip())
    now = datetime.now(timezone.utc)
    q = await db.execute(
        select(PasswordResetToken).where(
            PasswordResetToken.token_hash == th,
            PasswordResetToken.used_at.is_(None),
            PasswordResetToken.expires_at > now,
        )
    )
    pr = q.scalar_one_or_none()
    if not pr:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired reset link. Request a new one.",
        )
    ur = await db.execute(select(User).where(User.id == pr.user_id))
    user = ur.scalar_one_or_none()
    if not user or not user.password_hash:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            detail="This account cannot set a password here.",
        )
    try:
        user.password_hash = hash_password(body.new_password)
    except ValueError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(e)) from e
    pr.used_at = now
    await db.commit()
    return {
        "ok": True,
        "message": "Password updated. You can sign in now.",
    }


@router.post("/login", response_model=TokenPair)
async def login(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
    body: LoginRequest,
):
    _enforce_limiter(_LOGIN_IP_LIMITER, f"login-ip:{_client_ip(request)}")
    try:
        try:
            user = await resolve_user_by_email(db, body.email)
        except SQLAlchemyError:
            logger.exception("auth.login database error")
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Sign-in is temporarily unavailable. Try again shortly.",
            ) from None

        if (
            not user
            or user.password_hash is None
            or not verify_password(body.password, user.password_hash)
        ):
            raise HTTPException(
                status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password",
            )
        if getattr(user, "deleted_at", None) is not None:
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Account is inactive")
        if getattr(user, "is_blocked", False):
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Account is blocked")
        if not user.is_active:
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Account is inactive")

        now = datetime.now(timezone.utc)
        user.last_login_at = now
        user.last_active_at = now
        tok = (body.device_token or "").strip()
        if tok:
            info = dict(user.device_info or {})
            info["push_token"] = tok[:512]
            info["push_token_updated_at"] = now.isoformat()
            user.device_info = info
        mem_q = await db.execute(select(Membership).where(Membership.user_id == user.id).limit(1))
        mem = mem_q.scalar_one_or_none()
        db.add(
            UserSession(
                user_id=user.id,
                business_id=mem.business_id if mem else None,
                login_at=now,
                is_active=True,
            )
        )
        await log_staff_login_if_applicable(db, user, mem)
        await db.flush()

        try:
            access = create_access_token(
                user.id,
                settings,
                token_version=int(getattr(user, "token_version", 0) or 0),
            )
            refresh = create_refresh_token(
                user.id,
                settings,
                token_version=int(getattr(user, "token_version", 0) or 0),
            )
        except Exception:
            logger.exception("auth.login token issue")
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Sign-in is temporarily unavailable. Try again shortly.",
            ) from None

        # Persist last_login / UserSession / push token (get_db does not auto-commit).
        await db.commit()

        return TokenPair(
            access_token=access,
            refresh_token=refresh,
            expires_in=settings.jwt_access_ttl_minutes * 60,
        )
    except HTTPException:
        raise
    except Exception:
        logger.exception("auth.login unexpected failure")
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Sign-in is temporarily unavailable. Try again shortly.",
        ) from None


@router.post("/google", response_model=TokenPair)
async def auth_google(
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
    body: GoogleAuthRequest,
):
    audiences = settings.google_oauth_client_id_list()
    if not audiences:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google Sign-In is not configured (set GOOGLE_OAUTH_CLIENT_IDS)",
        )
    try:
        claims = await verify_google_id_token_async(body.id_token, audiences)
    except ValueError as e:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail=str(e)) from e

    sub = claims.get("sub")
    email = (claims.get("email") or "").strip().lower()
    if not sub or not email:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="Google account has no email")
    if claims.get("email_verified") is False:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="Google email is not verified")

    r_sub = await db.execute(select(User).where(User.google_sub == sub))
    user = r_sub.scalar_one_or_none()
    if user:
        gn = claims.get("name")
        if (
            gn
            and isinstance(gn, str)
            and gn.strip()
            and not (user.name and user.name.strip())
        ):
            user.name = gn.strip()
            await db.commit()
            await db.refresh(user)
    if not user:
        r_email = await db.execute(select(User).where(User.email == email))
        user = r_email.scalar_one_or_none()
        if user:
            if user.google_sub is None:
                user.google_sub = sub
            elif user.google_sub != sub:
                raise HTTPException(
                    status.HTTP_409_CONFLICT,
                    detail="This email is already linked to a different sign-in method",
                )
            gn2 = claims.get("name")
            if (
                gn2
                and isinstance(gn2, str)
                and gn2.strip()
                and not (user.name and user.name.strip())
            ):
                user.name = gn2.strip()
            await db.commit()
            await db.refresh(user)
        else:
            if not settings.allow_public_registration:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=(
                        "Self-registration is disabled. Ask your workspace owner to create "
                        "your account from Settings → Users."
                    ),
                )
            uname = await _allocate_username(db, email, sub)
            raw_name = claims.get("name")
            disp = raw_name.strip()[:255] if isinstance(raw_name, str) and raw_name.strip() else None
            user = User(
                email=email,
                username=uname,
                password_hash=None,
                phone=None,
                name=disp,
                google_sub=sub,
            )
            if settings.superadmin_bootstrap_email and email == settings.superadmin_bootstrap_email.strip().lower():
                user.is_super_admin = True
            db.add(user)
            await db.flush()
            biz = Business(name="Harisree workspace")
            db.add(biz)
            await db.flush()
            db.add(Membership(user_id=user.id, business_id=biz.id, role="owner"))
            await db.commit()
            await db.refresh(user)

    access = create_access_token(
        user.id,
        settings,
        token_version=int(getattr(user, "token_version", 0) or 0),
    )
    refresh = create_refresh_token(
        user.id,
        settings,
        token_version=int(getattr(user, "token_version", 0) or 0),
    )
    return TokenPair(
        access_token=access,
        refresh_token=refresh,
        expires_in=settings.jwt_access_ttl_minutes * 60,
    )


# A retry of the same refresh token inside this window (lost response, two tabs) is tolerated; later reuse means theft.
_REFRESH_REUSE_GRACE = timedelta(seconds=30)


async def _consume_refresh_jti(db: AsyncSession, user: User, jti: str | None) -> None:
    """Mark a refresh token as used. Reuse after the grace window revokes every session of the user."""
    if not jti:
        return  # minted before single-use support: accepted once, the reply carries a jti
    now = datetime.now(timezone.utc)
    prior = await db.get(UsedRefreshToken, jti)
    if prior is None:
        db.add(UsedRefreshToken(jti=jti, user_id=user.id, used_at=now))
        keep = timedelta(days=get_settings().jwt_refresh_ttl_days + 1)
        try:
            await db.execute(delete(UsedRefreshToken).where(UsedRefreshToken.used_at < now - keep))
            await db.commit()
        except IntegrityError:  # two tabs in the same moment: the other one was written first
            await db.rollback()
            await db.refresh(user)
        return
    used_at = prior.used_at if prior.used_at.tzinfo else prior.used_at.replace(tzinfo=timezone.utc)
    if now - used_at <= _REFRESH_REUSE_GRACE:
        return
    user.token_version = int(getattr(user, "token_version", 0) or 0) + 1
    await db.commit()
    raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Token reused")


@router.post("/refresh", response_model=TokenPair)
async def refresh_token(
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
    body: RefreshRequest,
):
    claims = decode_refresh_token(body.refresh_token, settings)
    if not claims:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")
    result = await db.execute(select(User).where(User.id == claims.user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="User not found")
    expected_tv = int(getattr(user, "token_version", 0) or 0)
    if claims.token_version != expected_tv:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Token revoked")
    await _consume_refresh_jti(db, user, claims.jti)
    # Same gates as login / get_current_user — blocked accounts must not mint new tokens.
    if getattr(user, "deleted_at", None) is not None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Account is inactive")
    if getattr(user, "is_blocked", False):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Account is blocked")
    if not user.is_active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Account is inactive")
    access = create_access_token(
        user.id,
        settings,
        token_version=expected_tv,
    )
    refresh = create_refresh_token(
        user.id,
        settings,
        token_version=expected_tv,
    )
    return TokenPair(
        access_token=access,
        refresh_token=refresh,
        expires_in=settings.jwt_access_ttl_minutes * 60,
    )
