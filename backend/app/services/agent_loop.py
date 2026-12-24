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
_ROMAN_ML = frozenset("ethra etra undu und unde enthu entha enth evide illa venam vende vangi vangiya vangan theernnu theernno kuravu kuravanu ennikku innu innale nale aanu ano cheyyu kaanikku parayu ente ethokke innathe masathe varanulla kittiyo vannu vanno ethre undo aara aaraanu tharunnathu cheythathu kaanikkoo mathi venda enthanu enganeyundu enganund kazhinja theernna kuranja kuravulla sadhanam sadhanangal vangi".split())


def detect_lang(text: str) -> str:
    """'ml' for Malayalam script or Malayalam typed in English letters, else 'en'."""
    if re.search(r"[\u0D00-\u0D7F]", text or ""):
        return "ml"
    return "ml" if set(re.findall(r"[a-z]+", (text or "").lower())) & _ROMAN_ML else "en"


# Plain questions the app understands by itself: no AI call, so the answer is there at once.
_QUICK: tuple[tuple[str, dict[str, Any]], ...] = (
    (r"(what( is|'s)?|which items?( are)?|show)?( me)?( the)? ?(low (on|in) stock|low stock|low stock items|running low)", {"topic": "low_stock"}),
    (r"(how many|total|number of|count of)( total)? (suppliers?|brokers?|items?|products?|categories|subcategories)( (and|,) (suppliers?|brokers?|items?|categories))*( (do|did) (we|i|you) have| are there| have we| in (the )?(shop|app|list|system))*( now| in total)?", {"topic": "lists"}),
    (r"(ആകെ )?എത്ര (സപ്ലയർ|സപ്ലയേഴ്സ്|ബ്രോക്കർ|ബ്രോക്കർമാർ|ഐറ്റം|supplier|broker|item)s?( ഉണ്ട്| ഉണ്ട)?", {"topic": "lists"}),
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


# The same questions in Malayalam, in its own letters or in English ones (after _plain below): they too are answered with no AI, so they work before a key is set.
_ST, _PU = "(സ്റ്റോക്ക്|stock|stok)", "(പർച്ചേസ്|പർച്ചേസുകൾ|വാങ്ങിയത്|purchase|purchases|vangiyathu|vangiyath)"
_WHAT = "(എന്ത്|എന്താണ്|എന്തൊക്കെ|എന്തൊക്കെയാണ്|എന്തെല്ലാം|എന്തെല്ലാമാണ്|ഏത്|ഏതൊക്കെ|ഏതൊക്കെയാണ്|ഏതെല്ലാം|enthu|entha|enthanu|enthokke|enthokkeyanu|ethu|ethokke)"
_SHOW = "( കാണിക്കൂ| കാണിക്ക്| കാണിക്കുക| പറയൂ| പറ| തരൂ| എത്ര| എത്രയാണ്| എത്രയായി| എന്താണ്| kaanikku| kanikku| kaanikkoo| parayu| ethra| ethrayanu| enthanu)?"
_THINGS = "( സാധനം| സാധനങ്ങൾ| ഐറ്റം| ഐറ്റങ്ങൾ| സ്റ്റോക്ക്| sadhanam| sadhanangal| item| items| stock)?"
_TODAY, _MONTH, _WEEK = "(ഇന്ന്|ഇന്നത്തെ|innu|innathe)", "(ഈ മാസം|ഈ മാസത്തെ|ee masam|ee masathe|i masam)", "(ഈ ആഴ്ച|ഈ ആഴ്ചത്തെ|ee aazhcha|ee azhcha|ee azhchathe)"
_QUICK_ML: tuple[tuple[str, dict[str, Any]], ...] = (
    (rf"({_WHAT} )?({_ST} )?(കുറവ്|കുറവാണ്|കുറവുണ്ട്|കുറവുള്ളത്|കുറഞ്ഞത്|തീർന്നത്|തീരാറായത്|kurav|kuravu|kuravanu|kuravundu|kuravullathu|theernnathu)( {_WHAT})?{_SHOW}", {"topic": "low_stock"}),
    (rf"({_WHAT} )?(കുറവുള്ള|കുറഞ്ഞ|തീർന്ന|kuravulla|kuranja|theernna){_THINGS}( {_WHAT})?{_SHOW}", {"topic": "low_stock"}),
    (rf"({_TODAY} )?{_WHAT}{_THINGS} (ഓർഡർ ചെയ്യണം|വാങ്ങണം|വാങ്ങിക്കണം|വേണം|order cheyyanam|vanganam|venam)", {"topic": "low_stock"}),
    (rf"{_TODAY} ({_WHAT} )?({_PU}|വാങ്ങി|എന്ത് വാങ്ങി|vangi){_SHOW}", {"topic": "purchases", "period": "today"}),
    (rf"{_WEEK} ({_WHAT} )?({_PU}|വാങ്ങി|vangi){_SHOW}", {"topic": "purchases", "period": "week"}),
    (rf"{_MONTH} ({_WHAT} |എത്ര |ethra )?({_PU}|വാങ്ങി|vangi){_SHOW}", {"topic": "purchases", "period": "month"}),
    (rf"(കഴിഞ്ഞ മാസം|കഴിഞ്ഞ മാസത്തെ|kazhinja masam|kazhinja masathe) (എത്ര |ethra )?({_PU}|വാങ്ങി|vangi){_SHOW}", {"topic": "purchases", "period": "last_month"}),
    (rf"({_WHAT} )?(വരാനുള്ള|വരാനുണ്ട്|വരാനുള്ളത്|ഇനി വരാനുള്ളത്|varanulla|varanullathu|varanundu)( സാധനം| സാധനങ്ങൾ| ലോഡ്| ലോഡുകൾ| ഡെലിവറി| sadhanam| sadhanangal| load| loads| delivery)?( {_WHAT})?{_SHOW}", {"topic": "deliveries"}),
    (rf"({_TODAY} )?(എണ്ണാത്തത്|എണ്ണാനുള്ളത്|എണ്ണാത്ത ഐറ്റം|ഇനി എണ്ണാനുള്ളത്|ennathathu|ennanullathu)( {_WHAT})?{_SHOW}", {"topic": "not_checked", "period": "today"}),
    (rf"({_TODAY} )?{_WHAT}{_THINGS} (എണ്ണാനുണ്ട്|എണ്ണാനുള്ളത്|എണ്ണണം|ennanundu|ennanam)", {"topic": "not_checked", "period": "today"}),
    (rf"(ആകെ |മൊത്തം |വെയർഹൗസിലെ |aake |motham )?{_ST}( എത്രയുണ്ട്| എത്ര ഉണ്ട്| ethrayundu| ethra undu|{_SHOW[1:-2]})", {"topic": "stock"}),
    (rf"(ആകെ|മൊത്തം|വെയർഹൗസിലെ|aake|motham) {_ST}", {"topic": "stock"}),
    (rf"({_TODAY} )?(കട|ഷോപ്പ്|കടയിലെ കാര്യങ്ങൾ|kada|shop) (എങ്ങനെയുണ്ട്|എങ്ങനെ ഉണ്ട്|എങ്ങനെ|enganeyundu|enganund|engane)( {_TODAY})?", {"topic": "status", "period": "today"}),
    (rf"{_TODAY} (കട|ഷോപ്പ്|kada|shop) (എങ്ങനെയുണ്ട്|എങ്ങനെ|enganeyundu|enganund)", {"topic": "status", "period": "today"}),
    (rf"({_TODAY} )?(സ്റ്റാഫ്|സ്റ്റാഫുകൾ|staff) (ഇന്ന് )?{_WHAT} (ചെയ്തു|ചെയ്തത്|cheythu|cheythathu)", {"topic": "staff", "period": "today"}),
    (rf"(ഞാൻ |njan )?{_TODAY} (ഞാൻ |njan )?{_WHAT} (ചെയ്തു|cheythu)", {"topic": "staff", "period": "today", "name": "me"}),
    (rf"(വില|റേറ്റ്|vila|rate) (മാറിയത്|മാറിയ സാധനങ്ങൾ|കൂടിയത്|കൂടിയ സാധനങ്ങൾ|മാറ്റം|മാറ്റങ്ങൾ|maariyathu|koodiyathu){_SHOW}", {"topic": "prices"}),
    (rf"({_TODAY} )?(വിറ്റത്|വിറ്റത് എത്ര|വിറ്റതോ കാണാതായതോ|വിറ്റതോ കാണാനില്ലാത്തതോ|vittathu|vittath){_SHOW}", {"topic": "sold", "period": "today"}),
    (rf"({_WHAT} )?(പ്രശ്നം|പ്രശ്നങ്ങൾ|പ്രശ്നമുണ്ടോ|അറിയിപ്പുകൾ|prashnam|prashnamundo)( ഉണ്ടോ| undo)?{_SHOW}", {"topic": "alerts", "period": "week"}),
    (r"(?P<name>.{2,60}?) (ആരാണ് തരുന്നത്|ആരാ തരുന്നത്|തരുന്നത് ആരാണ്|ആരുടെ കൈയിൽ നിന്നാണ്|aaranu tharunnathu|aara tharunnathu|tharunnathu aaranu)", {"topic": "sellers"}),
    (r"(?P<name>.{2,60}?) (നമ്പർ|ഫോൺ നമ്പർ|phone number|number) (എന്താണ്|തരൂ|പറയൂ|enthanu|tharu|parayu)", {"topic": "sellers"}),
)


def _plain(t: str) -> str:
    """Two ways to type the same Malayalam letter count as one (ന്‍ and ൻ), and joiners do not matter."""
    for a, b in (("ന്\u200d", "ൻ"), ("ര്\u200d", "ർ"), ("ല്\u200d", "ൽ"), ("ള്\u200d", "ൾ"), ("ണ്\u200d", "ൺ")):
        t = t.replace(a, b)
    return t.replace("\u200c", "").replace("\u200d", "")


def quick_plan(text: str) -> dict[str, Any] | None:
    """The report a plain question asks for, or None when the AI has to read it. Only whole-sentence matches count."""
    t = re.sub(r"\s+", " ", re.sub(r"[?.!,]+", " ", _plain((text or "").lower()))).strip()
    for pattern, args in (*_QUICK, *_QUICK_ML):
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


_WORDS = {
    "unreachable": ("I could not reach the assistant. Please try again.", "അസിസ്റ്റന്റിനെ കിട്ടുന്നില്ല. ഒന്നുകൂടി നോക്കൂ."),
    "nothing": ("I have nothing to add.", "വേറെ ഒന്നും പറയാനില്ല."),
    "simpler": ("I could not finish that. Please ask in a simpler way.", "അത് പൂർത്തിയാക്കാൻ പറ്റിയില്ല. കുറച്ചുകൂടി ലളിതമായി ചോദിക്കൂ."),
    "recording": ("The recording is empty or too long. Please try again.", "റെക്കോർഡിങ് ശരിയായില്ല. ഒന്നുകൂടി പറയൂ."),
    "unclear": ("I could not understand the recording. Please try again.", "പറഞ്ഞത് മനസ്സിലായില്ല. ഒന്നുകൂടി പറയൂ."),
    "silence": ("I did not hear anything. Please try again.", "ഒന്നും കേട്ടില്ല. ഒന്നുകൂടി പറയൂ."),
}


def words(key: str, lang: str | None) -> str:
    return _WORDS[key][1 if lang == "ml" else 0]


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
    reply: str | None = None,
) -> AsyncIterator[dict[str, Any]]:
    tools = [t for t in registry.describe(ctx) if not (answerers and t["name"] in REPLACED_BY_REPORT)]
    # Malayalam chosen by the person holds for every answer; otherwise the answer follows the question.
    lang = "ml" if reply == "ml" else detect_lang(user_text)
    # Earlier turns of this chat (text only), so "the 1KG one" or "yes, 20" can refer back to what was asked.
    prior = [{"role": h["role"], "content": h["content"][:600]} for h in (history or [])[-8:]]
    seen = [{"role": "screen", "content": _clip(context)}] if context else []
    messages: list[dict[str, Any]] = [*prior, *seen, *([{"role": "language", "content": "ml"}] if reply == "ml" else []), {"role": "user", "content": user_text}]
    quick = quick_plan(user_text) if answerers else None
    said = ""  # the server's own sentence for the last report
    corrected = False
    for _ in range(max_steps):
        try:
            step, quick = (quick or await planner(messages, tools)), None
        except Exception:  # provider down, bad JSON, timeout: never leak internals
            yield {"type": "text", "text": words("unreachable", lang)}
            yield {"type": "done"}
            return
        name = step.get("tool") if isinstance(step, dict) else None
        if not name:
            text = str((step or {}).get("text") or "").strip() or words("nothing", lang)
            if lang == "ml" and not re.search(r"[\u0D00-\u0D7F]", text):
                # A Malayalam question never ends in English: the report's own sentence, or the AI writes it once more.
                if said:
                    text = said
                elif not corrected:
                    corrected = True
                    messages += [{"role": "assistant", "content": text[:600]}, {"role": "language", "content": "ml: write that answer again in Malayalam script"}]
                    continue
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
            if name in (answerers or {}) and isinstance(result, dict):
                said = answerers[name](result, "ml" if step.get("lang") == "ml" else lang)  # type: ignore[index]
            if said and name in (answerers or {}) and not step.get("more"):
                # The server already wrote the sentence from the same numbers: no second AI call.
                yield {"type": "text", "text": said}
                yield {"type": "done"}
                return
            messages.append({"role": "tool", "name": name, "content": _clip(result)})
        except ToolError as e:
            # Unknown / forbidden / bad-argument: tell the model so it can recover.
            detail = str(e)
            messages.append({"role": "tool", "name": name, "content": "error: " + e.code + (f" - {detail}" if detail and detail != e.code else "")})
    yield {"type": "text", "text": words("simpler", lang)}
    yield {"type": "done"}


def build_json_planner(call_json: Callable[[str], Awaitable[dict[str, Any] | None]]) -> Planner:
    """Planner for providers that return one JSON object per call (Gemini/OpenAI/Groq helpers)."""

    async def planner(messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]:
        from app.services.business_time import business_today

        today = business_today()
        asked = next((str(m.get("content") or "") for m in reversed(messages) if m.get("role") == "user"), "")
        malayalam = any(m.get("role") == "language" for m in messages)
        prompt = (
            f"Today is {today.strftime('%A')}, {today.isoformat()}. Work out 'yesterday', 'last week' or 'this month' from this date; never guess a date, and never tell the user these dates unless they ask. "
            "You are Harisree Assistant, the helper inside the Harisree warehouse purchase app. Answer using the tools when data is needed. "
            "Reply with ONE JSON object only: either {\"tool\": name, \"args\": {...}, \"lang\": \"en\" or \"ml\"} to use a tool, or {\"text\": answer} when no tool is needed. "
            "Add \"more\": true to a tool step only when you must read its result before another step. "
            "For any question about stock, purchases, spend, suppliers, brokers, deliveries, prices, what was sold or what to order, use the report tool: the app shows the answer itself. Never invent numbers and never answer a data question from memory. "
            "lang and the language of text follow the user's latest message: English message -> English reply; Malayalam message, also when typed in English letters -> Malayalam reply (Malayalam script), the simple spoken Malayalam of Kerala shops, not bookish. Tool names and item names stay as they are. "
            + ("THIS PERSON CHOSE MALAYALAM: lang is always \"ml\" and text is always in Malayalam script, even when the message is in English. " if malayalam else "")
            + f"The latest message is in {'Malayalam' if detect_lang(asked) == 'ml' else 'English (unless its words are Malayalam in English letters)'}. "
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
