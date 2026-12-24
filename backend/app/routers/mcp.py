"""Remote MCP server (F4): JSON-RPC 2.0 over HTTP at POST /mcp.

Auth is the normal bearer access token (the "token fallback"; OAuth+PKCE is F4b).
Tools are the shared registry, so permissions and staff redaction match the app.

Safety rule: an MCP client can only PROPOSE a write. The reply carries a one-time
approval code and says the user must approve it in the Harisree app; this server has
no tool that confirms, so a model can never approve its own change.
"""
from __future__ import annotations

import json
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import JSONResponse, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import get_current_user
from app.models import Membership, User
from app.routers.agent_tools import REGISTRY, _ctx
from app.routers.agent_waiting import hold
from app.services.tool_registry import ToolContext, ToolError

router = APIRouter(tags=["mcp"])

PROTOCOL_VERSION = "2025-03-26"
_JSON_TYPES = {str: "string", float: "number", int: "integer", bool: "boolean"}


def _rpc_ok(rid: Any, result: Any) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": rid, "result": result}


def _rpc_err(rid: Any, code: int, message: str) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": rid, "error": {"code": code, "message": message}}


def _tool_schema(spec: dict[str, Any], tool: Any) -> dict[str, Any]:
    def js(t: type) -> dict[str, Any]:
        return {"type": "array", "items": {"type": "object"}} if t is list else {"type": _JSON_TYPES.get(t, "string")}

    props = {k: js(t) for k, t in tool.params.items()}
    props.update({k: js(t) for k, t in tool.optional.items()})
    return {"type": "object", "properties": props, "required": list(tool.params), "additionalProperties": False}


def _text(payload: Any, *, error: bool = False) -> dict[str, Any]:
    return {"content": [{"type": "text", "text": json.dumps(payload, default=str, ensure_ascii=False)}], "isError": error}


def _words(e: ToolError) -> str:
    """An error the AI tool can act on, in plain words."""
    s = str(e)
    return {
        "missing_argument": f"{s} is missing.", "bad_argument": f"{s} is not right. Send it as described." if " " not in s else s, "unexpected_argument": f"{s} is not known here. Leave it out.",
        "unknown_tool": "There is no such action.", "forbidden": "This person may not do this in Harisree.",
    }.get(e.code, s)


async def _pick_membership(db: AsyncSession, user: User, business_id: str | None) -> Membership | None:
    q = select(Membership).where(Membership.user_id == user.id).order_by(Membership.created_at)
    if business_id:
        try:
            q = q.where(Membership.business_id == uuid.UUID(business_id))
        except ValueError:
            return None
    return (await db.execute(q.limit(1))).scalar_one_or_none()


async def _handle(msg: dict[str, Any], ctx: ToolContext) -> dict[str, Any] | None:
    rid, method = msg.get("id"), msg.get("method")
    params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
    if method == "initialize":
        return _rpc_ok(rid, {
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "harisree-purchase-assistant", "version": "1"},
        })
    if method == "ping":
        return _rpc_ok(rid, {})
    if isinstance(method, str) and method.startswith("notifications/"):
        return None
    if method == "tools/list":
        tools = []
        for spec in REGISTRY.describe(ctx):
            tool = REGISTRY._tools[spec["name"]]
            desc = spec["description"] + (" (proposes a change; the user approves it in the app)" if spec["writes"] else "")
            tools.append({"name": spec["name"], "description": desc, "inputSchema": _tool_schema(spec, tool)})
        return _rpc_ok(rid, {"tools": tools})
    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        tool = REGISTRY._tools.get(name) if isinstance(name, str) else None
        try:
            if tool is not None and tool.writes:
                p = await hold(ctx, name, args, "AI tool")
                return _rpc_ok(rid, _text({
                    "status": "needs_user_approval",
                    "prepared": p["about"],
                    "next": "NOT saved yet. Ask the user to open Harisree, check the form and tap Save.",
                }))
            if not isinstance(name, str):
                return _rpc_err(rid, -32602, "missing tool name")
            return _rpc_ok(rid, _text(await REGISTRY.call_read(name, args, ctx)))
        except ToolError as e:
            return _rpc_ok(rid, _text({"error": _words(e)}, error=True))
    return _rpc_err(rid, -32601, "method not found")


@router.post("/mcp")
async def mcp_endpoint(
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    x_business_id: Annotated[str | None, Header()] = None,
):
    try:
        body = await request.json()
    except Exception:
        return JSONResponse(_rpc_err(None, -32700, "parse error"), status_code=400)
    m = await _pick_membership(db, user, x_business_id)
    if m is None:
        return JSONResponse(_rpc_err(None, -32001, "no business access"), status_code=403)
    ctx = _ctx(m.business_id, m, db, user)
    if isinstance(body, list):  # batch
        outs = [r for r in [await _handle(x, ctx) for x in body if isinstance(x, dict)] if r is not None]
        return JSONResponse(outs) if outs else Response(status_code=202)
    if not isinstance(body, dict):
        return JSONResponse(_rpc_err(None, -32600, "invalid request"), status_code=400)
    out = await _handle(body, ctx)
    return JSONResponse(out) if out is not None else Response(status_code=202)
