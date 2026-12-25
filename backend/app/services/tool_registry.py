"""Shared tool registry for the in-app agent, voice and MCP (F1).

One definition per tool; every surface calls the same registry so permissions,
redaction and the confirm step cannot drift between them.

Rules (CLAUDE.md): a WRITE tool never runs on the first call. ``propose`` validates the
arguments and returns a human-readable summary plus a one-time ``confirm_token``;
only ``confirm`` (same actor, same business, unexpired token, used once) executes it.
READ results are role-redacted: staff never see money fields.
"""
from __future__ import annotations

import secrets
import time
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable

from app.services import ai_risk
from app.services.staff_view import (
    _LINE_FINANCIAL_KEYS,
    _REPORT_MONEY_KEYS,
    should_redact_financials,
)

# Everything staff must never get back from a tool: report money keys, line money keys,
# and plain price fields.
_STAFF_HIDDEN_KEYS = (
    frozenset(_REPORT_MONEY_KEYS)
    | frozenset(_LINE_FINANCIAL_KEYS)
    | {"selling_price", "default_purchase_price", "price", "cost", "total", "balance", "paid_amount"}
)


def _strip(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {k: _strip(v) for k, v in obj.items() if k not in _STAFF_HIDDEN_KEYS}
    if isinstance(obj, list):
        return [_strip(v) for v in obj]
    return obj

Handler = Callable[["ToolContext", dict[str, Any]], Awaitable[Any]]
Summarizer = Callable[[dict[str, Any]], str]
# Runs at PROPOSE time: validates and resolves loose input (item names, supplier names) into exact ids
# and returns the normalised args. Those are what the user sees in the confirm card and what runs on confirm.
Preparer = Callable[["ToolContext", dict[str, Any]], Awaitable[dict[str, Any]]]

CONFIRM_TTL_SECONDS = 300


class ToolError(Exception):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


@dataclass(frozen=True)
class ToolContext:
    business_id: str
    user_id: str
    role: str
    permissions: dict[str, bool] = field(default_factory=dict)
    db: Any = None
    membership: Any = None
    user: Any = None
    store: Any = None  # PendingStore override (DB-backed in the API)
    audit: Any = None  # async (tool_name, args) -> None, called after a confirmed write succeeds


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    params: dict[str, type]  # required argument names -> python type
    handler: Handler
    writes: bool = False
    permission: str | None = None  # permission key required (owner always passes)
    summarize: Summarizer | None = None
    optional: dict[str, type] = field(default_factory=dict)  # accepted but not required
    prepare: Preparer | None = None
    roles: frozenset[str] | None = None  # only these roles, as on the matching page


@dataclass
class _Pending:
    tool: str
    args: dict[str, Any]
    business_id: str
    user_id: str
    expires_at: float


class InMemoryPendingStore:
    """Default store (tests, single process). The API injects a DB-backed one."""

    def __init__(self) -> None:
        self._pending: dict[str, _Pending] = {}

    async def put(self, token: str, p: _Pending, now: float) -> None:
        for tok in [t for t, x in self._pending.items() if x.expires_at < now]:
            del self._pending[tok]
        self._pending[token] = p

    async def pop(self, token: str) -> _Pending | None:
        return self._pending.pop(token, None)


class ToolRegistry:
    def __init__(self, *, clock: Callable[[], float] = time.monotonic) -> None:
        self._tools: dict[str, Tool] = {}
        self._store = InMemoryPendingStore()
        self._clock = clock

    def register(self, tool: Tool) -> None:
        if tool.name in self._tools:
            raise ValueError(f"duplicate tool {tool.name}")
        self._tools[tool.name] = tool

    def describe(self, ctx: ToolContext) -> list[dict[str, Any]]:
        """Tools this actor may use (what an agent or MCP client is told exists)."""
        return [
            {
                "name": t.name,
                "description": t.description,
                "writes": t.writes,
                "params": {k: v.__name__ for k, v in t.params.items()},
                "optional": {k: v.__name__ for k, v in t.optional.items()},
            }
            for t in self._tools.values()
            if self._allowed(t, ctx)
        ]

    @staticmethod
    def _allowed(tool: Tool, ctx: ToolContext) -> bool:
        if tool.roles is not None and ctx.role not in tool.roles:
            return False
        if tool.permission is None or ctx.role == "owner":
            return True
        return bool(ctx.permissions.get(tool.permission))

    def _get(self, name: str, ctx: ToolContext) -> Tool:
        tool = self._tools.get(name)
        if tool is None:
            raise ToolError("unknown_tool", name)
        if not self._allowed(tool, ctx):
            raise ToolError("forbidden", name)
        return tool

    @staticmethod
    def _check_args(tool: Tool, args: dict[str, Any]) -> None:
        def ok(typ: type, val: Any) -> bool:
            if typ is float and isinstance(val, int) and not isinstance(val, bool):
                return True
            return isinstance(val, typ) and not (typ in (int, float) and isinstance(val, bool))

        for key, typ in tool.params.items():
            if key not in args:
                raise ToolError("missing_argument", key)
            if not ok(typ, args[key]):
                raise ToolError("bad_argument", key)
        for key, typ in tool.optional.items():
            if key in args and args[key] is not None and not ok(typ, args[key]):
                raise ToolError("bad_argument", key)
        extra = set(args) - set(tool.params) - set(tool.optional)
        if extra:
            raise ToolError("unexpected_argument", sorted(extra)[0])

    @staticmethod
    def _redact(result: Any, ctx: ToolContext) -> Any:
        return _strip(result) if should_redact_financials(ctx.role) else result

    async def call_read(self, name: str, args: dict[str, Any], ctx: ToolContext) -> Any:
        tool = self._get(name, ctx)
        if tool.writes:
            raise ToolError("needs_confirm", name)
        self._check_args(tool, args)
        return self._redact(await tool.handler(ctx, args), ctx)

    async def propose(self, name: str, args: dict[str, Any], ctx: ToolContext) -> dict[str, Any]:
        tool = self._get(name, ctx)
        if not tool.writes:
            raise ToolError("not_a_write", name)
        if not ai_risk.by_tap(name):
            raise ToolError("forbidden", ai_risk.BY_HAND)
        self._check_args(tool, args)
        if tool.prepare is not None:
            args = await tool.prepare(ctx, args)  # may raise ToolError with a message the agent can act on
        token = secrets.token_urlsafe(16)
        pending = _Pending(
            tool=name,
            args=dict(args),
            business_id=ctx.business_id,
            user_id=ctx.user_id,
            expires_at=self._clock() + CONFIRM_TTL_SECONDS,
        )
        await (ctx.store or self._store).put(token, pending, self._clock())
        summary = tool.summarize(args) if tool.summarize else f"{name} {args}"
        return {"status": "needs_confirm", "summary": summary, "confirm_token": token}

    async def confirm(self, token: str, ctx: ToolContext) -> Any:
        pending = await (ctx.store or self._store).pop(token)  # single use, even if it then fails
        return await self.execute_pending(pending, ctx)

    def summarize_pending(self, tool_name: str, args: dict[str, Any]) -> str:
        tool = self._tools.get(tool_name)
        if tool is None:
            return tool_name
        return tool.summarize(args) if tool.summarize else f"{tool_name} {args}"

    async def execute_pending(self, pending: "_Pending | None", ctx: ToolContext) -> Any:
        if pending is None or pending.expires_at < self._clock():
            raise ToolError("invalid_or_expired_token")
        if pending.business_id != ctx.business_id or pending.user_id != ctx.user_id:
            raise ToolError("invalid_or_expired_token")
        tool = self._get(pending.tool, ctx)
        result = await tool.handler(ctx, pending.args)
        if ctx.audit is not None:
            await ctx.audit(pending.tool, pending.args)  # who changed what, via the agent
        return self._redact(result, ctx)
