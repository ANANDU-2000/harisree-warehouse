"""Sign-in for outside AI tools (OAuth 2.1 with PKCE, as Claude and ChatGPT ask), and the owner's list of them.

The person signs in to Harisree itself and presses Allow on /connect/allow; the AI tool never sees the password."""
from __future__ import annotations

import re
import uuid
from typing import Annotated, Any
from urllib.parse import parse_qs, urlencode

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import get_current_user, require_owner_membership
from app.middleware.rate_limit import SlidingWindowLimiter, client_ip
from app.models import ConnectedAI, Membership, User
from app.services import connected_ai as C

router = APIRouter(tags=["connected-ai"])
owner_router = APIRouter(prefix="/v1/businesses/{business_id}/connected-ai", tags=["connected-ai"])

_REGISTER = SlidingWindowLimiter(max_requests=30, window_seconds=3600.0)
_TOKEN = SlidingWindowLimiter(max_requests=120, window_seconds=60.0)
# The public fingerprint of the key that signs the Android app (apps/android). The key itself is never here.
ANDROID_KEY = "24:3A:CD:3C:AD:45:D0:06:9E:B5:0B:BE:9A:BF:8C:F7:EF:2C:0F:0E:9B:76:B2:2B:1A:E6:F1:14:69:34:7E:F9"
_NO_STORE = {"Cache-Control": "no-store", "Pragma": "no-cache"}

Db = Annotated[AsyncSession, Depends(get_db)]
Owner = Annotated[Membership, Depends(require_owner_membership)]


def _bad(code: str, message: str, status: int = 400) -> JSONResponse:
    return JSONResponse({"error": code, "error_description": message}, status_code=status, headers=_NO_STORE)


@router.get("/.well-known/assetlinks.json")
async def android_app():
    """Tells Android that this address and the app signed with this key belong together: no address bar, alerts under its own name."""
    return JSONResponse([{"relation": ["delegate_permission/common.handle_all_urls"], "target": {
        "namespace": "android_app", "package_name": "com.harisree.warehouse", "sha256_cert_fingerprints": [ANDROID_KEY]}}])


@router.get("/.well-known/oauth-protected-resource")
@router.get("/.well-known/oauth-protected-resource/mcp")
async def resource_info(request: Request):
    base = C.base_url(request)
    return {"resource": f"{base}/mcp", "resource_name": "Harisree Warehouse", "authorization_servers": [base], "bearer_methods_supported": ["header"], "scopes_supported": ["harisree"]}


@router.get("/.well-known/oauth-authorization-server")
@router.get("/.well-known/oauth-authorization-server/mcp")
async def server_info(request: Request):
    base = C.base_url(request)
    return {
        "issuer": base, "authorization_endpoint": f"{base}/connect/allow", "token_endpoint": f"{base}/oauth/token", "registration_endpoint": f"{base}/oauth/register",
        "response_types_supported": ["code"], "grant_types_supported": ["authorization_code", "refresh_token"], "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none"], "scopes_supported": ["harisree"], "authorization_response_iss_parameter_supported": True,
    }


@router.post("/oauth/register", status_code=201)
async def register(request: Request):
    """An AI tool introduces itself. Nothing is stored, and only the known return addresses are taken."""
    if not _REGISTER.allow(f"connect-register:{client_ip(request)}"):
        return _bad("temporarily_unavailable", "Too many tries. Wait an hour.", 429)
    try:
        body = await request.json()
        backs = [str(x) for x in body.get("redirect_uris") or []]
    except Exception:  # noqa: BLE001
        return _bad("invalid_client_metadata", "Send JSON with redirect_uris.")
    base = C.base_url(request)
    good = [b for b in backs[:10] if C.tool_name(b, base)]
    if not good:
        return _bad("invalid_redirect_uri", "Only Claude and ChatGPT can connect to Harisree.")
    return JSONResponse({"client_id": C.new_client_id(good), "client_name": C.tool_name(good[0], base), "redirect_uris": good, "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"], "token_endpoint_auth_method": "none"}, status_code=201, headers=_NO_STORE)


@router.post("/oauth/token")
async def token(request: Request, db: Db):
    if not _TOKEN.allow(f"connect-token:{client_ip(request)}"):
        return _bad("temporarily_unavailable", "Too many tries. Wait a minute.", 429)
    raw = await request.body()
    if len(raw) > 20_000:
        return _bad("invalid_request", "Too long.")
    f = {k: v[0] for k, v in parse_qs(raw.decode("utf-8", "replace")).items()}
    grant = f.get("grant_type")
    if grant == "authorization_code":
        out = await C.use_code(db, f.get("code", ""), f.get("client_id", ""), f.get("redirect_uri", ""), f.get("code_verifier", ""), f.get("resource", ""))
    elif grant == "refresh_token":
        out = await C.renew(db, f.get("refresh_token", ""), f.get("client_id", ""))
    else:
        return _bad("unsupported_grant_type", "Use authorization_code or refresh_token.")
    if out is None:
        return _bad("invalid_grant", "This connection is closed or too old. Connect Harisree again.")
    return JSONResponse(out, headers=_NO_STORE)


# ---------------------------------------------------------------- the owner's side, with the normal sign-in

class AskIn(BaseModel):
    """What the AI tool put in the address of the Allow page."""

    client_id: str = Field(max_length=4000)
    redirect_uri: str = Field(max_length=500)
    response_type: str = Field(default="", max_length=40)
    code_challenge: str = Field(default="", max_length=200)
    code_challenge_method: str = Field(default="", max_length=20)
    state: str = Field(default="", max_length=4000)
    resource: str = Field(default="", max_length=500)


def _check(request: Request, body: AskIn) -> tuple[str, str]:
    """(name of the AI tool, our address). Refuses anything that does not fit."""
    base = C.base_url(request)
    name = C.tool_name(body.redirect_uri, base)
    if name is None or body.redirect_uri not in (C.client_backs(body.client_id) or []):
        raise HTTPException(422, {"code": "unknown_tool", "message": "This request did not come from Claude or ChatGPT. Do not allow it. Close this page."})
    if body.response_type != "code" or body.code_challenge_method != "S256" or not re.fullmatch(r"[A-Za-z0-9_-]{43}", body.code_challenge) or body.resource.rstrip("/") not in ("", f"{base}/mcp"):
        raise HTTPException(422, {"code": "bad_request", "message": "The request is not complete. Start again from the AI tool."})
    return name, base


@owner_router.post("/ask")
async def ask(business_id: uuid.UUID, body: AskIn, request: Request, _m: Owner, db: Db):
    """Which AI tool asks, for the Allow page."""
    name, _ = _check(request, body)
    return {"name": name, "on": await C.is_on(db, business_id)}


@owner_router.post("/allow")
async def allow(business_id: uuid.UUID, body: AskIn, request: Request, _m: Owner, user: Annotated[User, Depends(get_current_user)], db: Db):
    name, base = _check(request, body)
    if not await C.is_on(db, business_id):
        raise HTTPException(409, {"code": "off", "message": "Outside AI is off. Turn it on in Settings, Connected AI."})
    code = await C.allow(db, user, business_id, name, {"client": C._hash(body.client_id), "back": body.redirect_uri, "challenge": body.code_challenge, "resource": f"{base}/mcp"})
    return {"to": f"{body.redirect_uri}?{urlencode({'code': code, **({'state': body.state} if body.state else {}), 'iss': base})}"}


@owner_router.post("/refuse")
async def refuse(business_id: uuid.UUID, body: AskIn, request: Request, _m: Owner):
    _, base = _check(request, body)
    return {"to": f"{body.redirect_uri}?{urlencode({'error': 'access_denied', **({'state': body.state} if body.state else {}), 'iss': base})}"}


@owner_router.get("")
async def overview(business_id: uuid.UUID, request: Request, _m: Owner, db: Db) -> dict[str, Any]:
    return {"on": await C.is_on(db, business_id), "address": f"{C.base_url(request)}/mcp", "questions_per_hour": C.QUESTIONS_PER_HOUR, "tools": await C.connected(db, business_id), "unfinished": await C.unfinished(db, business_id)}


class SwitchIn(BaseModel):
    on: bool


@owner_router.put("")
async def switch(business_id: uuid.UUID, body: SwitchIn, _m: Owner, db: Db):
    await C.set_on(db, business_id, body.on)
    return {"on": body.on}


@owner_router.delete("/{connection_id}", status_code=204)
async def disconnect(business_id: uuid.UUID, connection_id: uuid.UUID, _m: Owner, db: Db):
    await C.forget(db, list((await db.execute(select(ConnectedAI.id).where(ConnectedAI.id == connection_id, ConnectedAI.business_id == business_id))).scalars()))
    await db.commit()
