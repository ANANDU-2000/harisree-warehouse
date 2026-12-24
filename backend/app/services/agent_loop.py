"""In-app agent loop over the shared tool registry (F2).

The model only ever *plans*: each step is either a tool call or final text. The loop
executes reads itself and feeds the (already role-redacted) result back. A write tool is
never executed here: it is proposed, the loop emits a ``confirm`` event with the
one-time token and stops; the user confirms through ``POST /agent/confirm``.
"""
from __future__ import annotations

import json
import re
from typing import Any, AsyncIterator, Awaitable, Callable

from app.services.tool_registry import ToolContext, ToolError, ToolRegistry

# planner(messages, tools) -> {"tool": name, "args": {...}} | {"text": "..."}
Planner = Callable[[list[dict[str, Any]], list[dict[str, Any]]], Awaitable[dict[str, Any]]]

MAX_STEPS = 4
MAX_RESULT_CHARS = 6000


DATA_CARD_TOOLS = frozenset({"stock_of", "low_stock", "recent_purchases", "purchase_summary", "report"})

# Words that only belong to Malayalam typed in English letters, so the reply can be in Malayalam too.
_ROMAN_ML = frozenset("ethra etra undu und unde enthu entha enth evide illa venam vende vangi vangiya vangan theernnu theernno kuravu kuravanu ennikku innu innale nale aanu ano cheyyu kaanikku parayu ente ethokke".split())


def detect_lang(text: str) -> str:
    """'ml' for Malayalam script or Malayalam typed in English letters, else 'en'."""
    if re.search(r"[\u0D00-\u0D7F]", text or ""):
        return "ml"
    return "ml" if set(re.findall(r"[a-z]+", (text or "").lower())) & _ROMAN_ML else "en"


# Plain questions the app understands by itself: no AI call, so the answer is there at once.
_QUICK: tuple[tuple[str, dict[str, Any]], ...] = (
    (r"(what( is|'s)?|which items?( are)?|show)?( me)?( the)? ?(low (on|in) stock|low stock|low stock items|running low)", {"topic": "low_stock"}),
    (r"what (should|do) (i|we) (need to )?(order|reorder|buy)( today| now)?", {"topic": "low_stock"}),
    (r"(which|what|show|any)?( me)?( the)? ?(deliveries|pending deliveries)( are)?( pending| waiting)?", {"topic": "deliveries"}),
    (r"(total |show )?(today'?s purchases?|purchases? today)( total)?", {"topic": "purchases", "period": "today"}),
    (r"(total |show )?(purchases?|spend|purchase report|purchase summary)( total| report| summary)? (for |in )?this month", {"topic": "purchases", "period": "month"}),
    (r"(show |what are )?(me )?(the |my )?(recent|latest|last|newest) (purchases|bills|orders)", {"topic": "purchases", "period": "month", "show": "bills"}),
    (r"(total |show )?(purchases?|spend|purchase report|purchase summary)( total| report| summary)? (for |in )?last month", {"topic": "purchases", "period": "last_month"}),
    (r"(total |show )?(purchases?|spend|purchase report|purchase summary)( total| report| summary)? (for |in )?this week", {"topic": "purchases", "period": "week"}),
    (r"(what was |what is |show )?(sold( or missing)?|sold today|sold or missing today)", {"topic": "sold", "period": "today"}),
    (r"(what is |which items are )?not (checked|counted)( yet)?( today)?", {"topic": "not_checked", "period": "today"}),
    (r"(who (has not|hasn't|did not|didn't) (count|counted)( yet)?( today)?)", {"topic": "staff", "period": "today"}),
    (r"(who|which supplier|which broker) (sells?|supplies|gives|has|brings)( us| me)? (the )?(?P<name>.{2,60})", {"topic": "sellers"}),
    (r"(call|ring) (the |my |our )?(?P<name>.{2,60}?)( supplier| broker)?", {"topic": "sellers"}),
    (r"(what is |give me |show )?(the )?(phone |mobile |contact )?number (of|for) (the )?(?P<name>.{2,60}?)( supplier| broker)?", {"topic": "sellers"}),
    (r"(?P<name>.{2,60}?)( supplier| broker)?(?: ?'s)? (phone number|mobile number|contact number)", {"topic": "sellers"}),
    (r"(show |what are the )?(price changes|which prices (changed|went up))", {"topic": "prices"}),
    (r"(how is|how's|show|what is|what's)( me)?( the| our| my)? ?(shop|store|warehouse|shop status|status|business)( status)?( doing)?( today| now)?", {"topic": "status", "period": "today"}),
    (r"(shop |warehouse )?(status|summary)( report)?( today| of today)?", {"topic": "status", "period": "today"}),
    (r"(what did|show what) (the |my |our )?(staff|people|team|everyone|workers) (do|did)( today)?|(show )?(the )?staff (work|report|activity)( today)?", {"topic": "staff", "period": "today"}),
    (r"(what did i do|what have i done|my work)( today)?", {"topic": "staff", "period": "today", "name": "me"}),
    (r"(what went wrong|any problems?|(show )?(the )?(alerts|problems))( this week)?", {"topic": "alerts", "period": "week"}),
    (r"(what went wrong|any problems?|(show )?(the )?(alerts|problems)) today", {"topic": "alerts", "period": "today"}),
    (r"(show |what is the )?(warehouse stock|stock report|total stock|stock summary)", {"topic": "stock"}),
    (r"(സ്റ്റോക്ക് കുറവ്|കുറവുള്ള (സ്റ്റോക്ക്|സാധനങ്ങൾ)|എന്താ(ണ്)? കുറവ്|എന്തൊക്കെ കുറവ്(ുണ്ട്|ാണ്)?)", {"topic": "low_stock"}),
    (r"(ഇന്നത്തെ പർച്ചേസ്)", {"topic": "purchases", "period": "today"}),
    (r"(ഈ മാസത്തെ പർച്ചേസ്)", {"topic": "purchases", "period": "month"}),
)


def quick_plan(text: str) -> dict[str, Any] | None:
    """The report a plain question asks for, or None when the AI has to read it. Only whole-sentence matches count."""
    t = re.sub(r"\s+", " ", re.sub(r"[?.!,]+", " ", (text or "").lower())).strip()
    for pattern, args in _QUICK:
        if m := re.fullmatch(pattern, t):
            return {"tool": "report", "args": {**args, **m.groupdict()}}
    return None


# The report tool answers these better; they stay available to API and MCP clients.
REPLACED_BY_REPORT = frozenset({"stock_of", "low_stock", "recent_purchases", "purchase_summary", "delivery_pipeline"})

_ASK = {
    "supplier": ("the supplier", "സപ്ലയർ ആരാണ്"), "item": ("the item", "ഏത് ഐറ്റം"), "qty": ("the quantity", "എത്ര എണ്ണം"),
    "rate": ("the purchase rate", "പർച്ചേസ് റേറ്റ് എത്ര"), "rate_basis": ("whether the purchase rate is per kg or per bag", "പർച്ചേസ് റേറ്റ് കിലോയ്ക്കാണോ ചാക്കിനാണോ"),
    "selling_rate": ("the selling rate", "സെല്ലിങ് റേറ്റ് എത്ര"), "selling_basis": ("whether the selling rate is per kg or per bag", "സെല്ലിങ് റേറ്റ് കിലോയ്ക്കാണോ ചാക്കിനാണോ"),
    "lines": ("the items and quantity", "ഏത് ഐറ്റം, എത്ര എണ്ണം"), "date": ("the date", "തീയതി ഏതാണ്"), "unit": ("the unit", "ഏത് യൂണിറ്റ്"),
}


def card_question(card: dict[str, Any], lang: str) -> str:
    """One short question for everything the form still needs, or the next step when it is complete."""
    if "action" in card:  # supplier, bill, payment and the like
        from app.services.agent_records import ask

        return ask(card, lang)
    if "types" in card:  # new items
        from app.services.agent_item_card import tell

        said = tell(card)
        text = said.get("ask") or said.get("read_back") or {"en": said.get("needs_tap") or "", "ml": "Selling rate purchase rate-നേക്കാൾ കുറവാണ്. നോക്കിയിട്ട് Save അമർത്തൂ."}
        return text[lang if lang in text else "en"]
    issues = card.get("issues") or []
    no_sell = any(ln.get("selling_rate") is None and not ln.get("no_selling_rate") for ln in card.get("lines") or [])
    if not issues and no_sell:
        return "സെല്ലിങ് റേറ്റ് എത്ര? അത് വേണ്ടെങ്കിൽ ഫോം നോക്കിയിട്ട് സേവ് അമർത്തിക്കോളൂ." if lang == "ml" else "What is the selling rate? If you do not want one, check the form and tap Save."
    if not issues:
        return "ഫോം റെഡിയാണ്. നോക്കിയിട്ട് സേവ് അമർത്തിക്കോളൂ." if lang == "ml" else "The form is ready. Check it, then tap Save."
    fields = list(dict.fromkeys([str(i.get("field")) for i in issues] + (["selling_rate"] if no_sell else [])))
    asks = [_ASK[f][1 if lang == "ml" else 0] for f in fields if f in _ASK]
    if not asks:
        return str(issues[0].get("message") or "Check the highlighted fields.")
    if lang == "ml":
        return ", ".join(asks) + "? ഒന്ന് പറയൂ."
    return "Please tell me " + (asks[0] if len(asks) == 1 else ", ".join(asks[:-1]) + " and " + asks[-1]) + "."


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
    answerers: dict[str, Callable[[dict[str, Any], str], str]] | None = None,
    context: dict[str, Any] | None = None,
) -> AsyncIterator[dict[str, Any]]:
    tools = [t for t in registry.describe(ctx) if not (answerers and t["name"] in REPLACED_BY_REPORT)]
    lang = detect_lang(user_text)
    # Earlier turns of this chat (text only), so "the 1KG one" or "yes, 20" can refer back to what was asked.
    prior = [{"role": h["role"], "content": h["content"][:600]} for h in (history or [])[-8:]]
    seen = [{"role": "screen", "content": _clip(context)}] if context else []
    messages: list[dict[str, Any]] = [*prior, *seen, {"role": "user", "content": user_text}]
    quick = quick_plan(user_text) if answerers else None
    for _ in range(max_steps):
        try:
            step, quick = (quick or await planner(messages, tools)), None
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
                card = await card_builders[name](ctx, args)  # type: ignore[index]
                yield {"type": "card", "tool": name, "card": card, "say": card_question(card, lang)}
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
            if name in (answerers or {}) and isinstance(result, dict) and not step.get("more"):
                # The server already wrote the sentence from the same numbers: no second AI call.
                yield {"type": "text", "text": answerers[name](result, "ml" if step.get("lang") == "ml" else lang)}  # type: ignore[index]
                yield {"type": "done"}
                return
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
        asked = next((str(m.get("content") or "") for m in reversed(messages) if m.get("role") == "user"), "")
        prompt = (
            f"Today is {today.strftime('%A')}, {today.isoformat()}. Work out 'yesterday', 'last week' or 'this month' from this date; never guess a date. "
            "You are Harisree Assistant, the helper inside the Harisree warehouse purchase app. Answer using the tools when data is needed. "
            "Reply with ONE JSON object only: either {\"tool\": name, \"args\": {...}, \"lang\": \"en\" or \"ml\"} to use a tool, or {\"text\": answer} when no tool is needed. "
            "Add \"more\": true to a tool step only when you must read its result before another step. "
            "For any question about stock, purchases, spend, suppliers, brokers, deliveries, prices, what was sold or what to order, use the report tool: the app shows the answer itself. Never invent numbers and never answer a data question from memory. "
            "lang and the language of text follow the user's latest message: English message -> English reply; Malayalam message, also when typed in English letters -> Malayalam reply (Malayalam script), the simple spoken Malayalam of Kerala shops, not bookish. Tool names and item names stay as they are. "
            f"The latest message is in {'Malayalam' if detect_lang(asked) == 'ml' else 'English (unless its words are Malayalam in English letters)'}. "
            "Earlier turns are in the conversation: when the user answers your question (for example picks one of the items you listed), combine it with what they asked before (quantity, action) and call the tool; do not forget the original request. "
            "A message with role screen says which page the user is looking at, what is on it, and the purchase form that is open. 'this', 'here' or 'why' means that page. When a form is open and the user adds or changes something, call the same tool again with ALL its values plus the change. "
            "For any other change (supplier, broker, category, item, goods received, damage, payment, bill) call its tool AT ONCE with what they said; the app shows the form and asks for the rest. "
            "For purchases: when the user says they bought, ordered or want to add goods, call create_purchase AT ONCE with what they said, even when the supplier, rate or quantity is missing: the app shows a form and asks for the rest. Leave out what they did not say; never guess it. "
            "Units: chakku, ചാക്ക്, sack and bag are all unit bag; petti, പെട്ടി and carton are box; tin and ടിൻ are tin. "
            "If the user's words say the rate is per kg (per kg, a kg, kilo, /kg) send rate_basis \"per_kg\"; if per bag (per bag, a bag, /bag, sack) send \"per_bag\". Read this from their message and earlier turns; leave it out when they did not say, the form will ask only when it is needed. Pass the user's rate number as rate, unchanged. "
            "rate is what we pay the supplier; selling_rate is what we sell at (selling rate, sale price, വിൽക്കുന്ന വില). One price alone is rate. Put a selling price in selling_rate, never in rate, with selling_rate_basis per_kg or per_bag when they said it. If they say a price is the same as last time, send same_rate or same_selling_rate true on that line. "
            "Keep answers short and plain. All money is Indian rupees: write amounts with the ₹ sign, never $.\n"
            "Tools: " + json.dumps(tools) + "\nConversation: " + json.dumps(messages, ensure_ascii=False)
        )
        out = await call_json(prompt)
        if not isinstance(out, dict):
            raise ValueError("planner returned no JSON")
        return out

    return planner
