"""In-app agent loop over the shared tool registry (F2).

The model only ever *plans*: each step is either a tool call or final text. The loop
executes reads itself and feeds the (already role-redacted) result back. A write tool is
never executed here: it is proposed, the loop emits a ``confirm`` event with the
one-time token and stops; the user confirms through ``POST /agent/confirm``.
"""
from __future__ import annotations

import json
from typing import Any, AsyncIterator, Awaitable, Callable

from app.services.tool_registry import ToolContext, ToolError, ToolRegistry

# planner(messages, tools) -> {"tool": name, "args": {...}} | {"text": "..."}
Planner = Callable[[list[dict[str, Any]], list[dict[str, Any]]], Awaitable[dict[str, Any]]]

MAX_STEPS = 4
MAX_RESULT_CHARS = 6000


DATA_CARD_TOOLS = frozenset({"stock_of", "low_stock", "recent_purchases", "purchase_summary"})


def _clip(obj: Any) -> str:
    text = json.dumps(obj, default=str, ensure_ascii=False)
    return text if len(text) <= MAX_RESULT_CHARS else text[:MAX_RESULT_CHARS] + "...(truncated)"


async def run_agent(
    registry: ToolRegistry,
    ctx: ToolContext,
    planner: Planner,
    user_text: str,
    *,
    history: list[dict[str, str]] | None = None,
    max_steps: int = MAX_STEPS,
    card_builders: dict[str, Callable[[ToolContext, dict[str, Any]], Awaitable[dict[str, Any]]]] | None = None,
) -> AsyncIterator[dict[str, Any]]:
    tools = registry.describe(ctx)
    # Earlier turns of this chat (text only), so "the 1KG one" or "yes, 20" can refer back to what was asked.
    prior = [{"role": h["role"], "content": h["content"][:600]} for h in (history or [])[-8:]]
    messages: list[dict[str, Any]] = [*prior, {"role": "user", "content": user_text}]
    for _ in range(max_steps):
        try:
            step = await planner(messages, tools)
        except Exception:  # provider down, bad JSON, timeout: never leak internals
            yield {"type": "text", "text": "I could not reach the assistant. Please try again."}
            yield {"type": "done"}
            return
        name = step.get("tool") if isinstance(step, dict) else None
        if not name:
            text = str((step or {}).get("text") or "").strip() or "I have nothing to add."
            yield {"type": "text", "text": text}
            yield {"type": "done"}
            return
        args = step.get("args") if isinstance(step.get("args"), dict) else {}
        spec = next((t for t in tools if t["name"] == name), None)
        try:
            if spec is not None and spec["writes"] and name in (card_builders or {}):
                # Shown as an editable card with every missing field highlighted: no second AI call to ask what is missing.
                yield {"type": "card", "tool": name, "card": await card_builders[name](ctx, args)}  # type: ignore[index]
                yield {"type": "done"}
                return
            if spec is not None and spec["writes"]:
                proposal = await registry.propose(name, args, ctx)
                yield {
                    "type": "confirm",
                    "tool": name,
                    "summary": proposal["summary"],
                    "confirm_token": proposal["confirm_token"],
                }
                yield {"type": "done"}
                return
            result = await registry.call_read(name, args, ctx)
            yield {"type": "tool", "tool": name}
            if name in DATA_CARD_TOOLS and isinstance(result, dict):
                # The screen draws these answers as cards; the same result still goes to the planner for the spoken/written reply.
                yield {"type": "data", "tool": name, "data": result}
            messages.append({"role": "tool", "name": name, "content": _clip(result)})
        except ToolError as e:
            # Unknown / forbidden / bad-argument: tell the model so it can recover.
            detail = str(e)
            messages.append({"role": "tool", "name": name, "content": "error: " + e.code + (f" - {detail}" if detail and detail != e.code else "")})
    yield {"type": "text", "text": "I could not finish that. Please ask in a simpler way."}
    yield {"type": "done"}


def build_json_planner(call_json: Callable[[str], Awaitable[dict[str, Any] | None]]) -> Planner:
    """Planner for providers that return one JSON object per call (Gemini/OpenAI/Groq helpers)."""

    async def planner(messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]:
        from app.services.business_time import business_today

        today = business_today()
        prompt = (
            f"Today is {today.strftime('%A')}, {today.isoformat()}. Work out 'yesterday', 'last week' or 'this month' from this date; never guess a date. "
            "You are Harisree Assistant, the helper inside the Harisree warehouse purchase app. Answer using the tools when data is needed. "
            "Reply with ONE JSON object only: either {\"tool\": name, \"args\": {...}} to use a tool, "
            "or {\"text\": answer} when done. Reply in the language of the user's latest message: English message -> English reply; Malayalam message -> Malayalam reply (Malayalam script). Tool names and item names stay as they are. Earlier turns are in the conversation: when the user answers your question (for example picks one of the items you listed), combine it with what they asked before (quantity, action) and call the tool; do not forget the original request. Never invent numbers. For purchases: if the user's words say the rate is per kg (per kg, a kg, kilo, /kg) send rate_basis \"per_kg\"; if per bag (per bag, a bag, /bag, sack) send \"per_bag\". Read this from their message and earlier turns, and ask only when they truly did not say. Pass the user's rate number as rate, unchanged. When details for a purchase are missing, ask for ALL of them in one message, not one at a time. Keep answers short and plain. All money is Indian rupees: write amounts with the ₹ sign, never $.\n"
            "Tools: " + json.dumps(tools) + "\nConversation: " + json.dumps(messages, ensure_ascii=False)
        )
        out = await call_json(prompt)
        if not isinstance(out, dict):
            raise ValueError("planner returned no JSON")
        return out

    return planner
