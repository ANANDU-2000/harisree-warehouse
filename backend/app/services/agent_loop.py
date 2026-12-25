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

from app.services import name_match
from app.services.agent_reports_more import guide_key
from app.services.grounding import Facts, numbers
from app.services.page_facts import for_ai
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
    *((rf"(please )?(list|show|give|tell|name)( me)?( out)?( (of )?(all|the|our|my|every))*( names of)?( (all|the|our))* ({w})( names| list)?( (we have|with (the )?(stock|quantity|qty)|in (the )?(shop|app|stock|warehouse)))*|(all|full) ({w})( list)?|({w}) list|what ({w}) (do we|are|have we)( have)?( there)?", {"topic": "lists", "show": k})
      for w, k in (("items?|products?|item", "items"), ("suppliers?", "suppliers"), ("brokers?", "brokers"), ("categories|category", "categories"), ("subcategories|subcategory", "subcategories"))),
    *((rf"(എല്ലാ |മുഴുവൻ )?({w}) (ലിസ്റ്റ്|list|പേരുകൾ|ആരൊക്കെ|ഏതൊക്കെ)( കാണിക്കൂ| കാണിക്ക്| ആണ്| ഉണ്ട്)?", {"topic": "lists", "show": k}) for w, k in (("ഐറ്റം|സാധനങ്ങൾ|item", "items"), ("സപ്ലയർ|supplier", "suppliers"), ("ബ്രോക്കർ|broker", "brokers"))),
    (r"(ആകെ )?എത്ര (സപ്ലയർ|സപ്ലയേഴ്സ്|ബ്രോക്കർ|ബ്രോക്കർമാർ|ഐറ്റം|supplier|broker|item)s?( ഉണ്ട്| ഉണ്ട)?", {"topic": "lists"}),
    (r"(what|how much|who) (do|should|must) (we|i) (have to |need to |still )?(owe|pay)( to)?( now| today)?( suppliers?)?|(show )?(the |our |supplier )?(pending |due |late )?(payments|dues)( due| pending)?|(what|how much|which bills?)( is| are)? (left |due )?to pay|(show )?(unpaid|late|due) bills", {"topic": "payments"}),
    (r"(how much|what) (do|should|must) (we|i) (have to |need to |still )?(owe|pay)( to)? (the )?(?P<name>.{2,60})|(what is |show )?(the )?(balance|dues?) (of|to|for) (the )?(?P<name2>.{2,60})", {"topic": "payments"}),
    (r"(show |what is |open )?(me )?(the )?last bill (of|from) (the )?(?P<name>.{2,60})", {"topic": "bill"}),
    (r"(please )?(share|send|whatsapp) (me )?(the |my )?(last (bill|purchase|order) (of|from) (the )?(?P<name>.{2,60}?)|(?P<name2>(bill|purchase|pur|order)( number| no)?[ -]*\d[\d-]*))( pdf)?( (on|by|in|through) whatsapp| to (the )?(staff|supplier))?", {"topic": "bill", "show": "share"}),
    (r"when did (we|i) last (buy|order|purchase|get) (the )?(?P<name>.{2,60})|(what is |what was |show )?(the )?last (purchase |buying )?(rate|price) (of|for) (the )?(?P<name2>.{2,60})", {"topic": "item"}),
    (r"(show |what is )?(me )?(the )?(history of (?P<name>.{2,60})|(?P<name2>.{2,60}) history)", {"topic": "history"}),
    (r"(show |what is |what are |which items are )?(the )?(slow|slow moving|not moving|dead)( stock| items)?", {"topic": "moving", "show": "slow"}),
    (r"(show |what is |what are |which items are )?(the )?(fast moving|moving fast|fast)( stock| items)?", {"topic": "moving", "show": "fast"}),
    (r"(show |open |what is )?(me )?(the )?(?P<name>(bill|purchase|pur)( number| no)?[ -]*\d[\d-]*)", {"topic": "bill"}),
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
    (r"(did|has) (?!we\b|i\b|you\b|any|some|the\b|they\b)(?P<name>[^ ]{2,30}( [^ ]{2,30})?) (count|counted|work|worked|do any work|done any work)( anything| stock)?( today)?", {"topic": "staff", "period": "today"}),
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
    (r"(ആർക്കൊക്കെ |ആർക്ക് |എത്ര |ethra |arkokke )?(രൂപ |പണം |പൈസ |roopa |panam |paisa )(കൊടുക്കാനുണ്ട്|കൊടുക്കാനുള്ളത്|കൊടുക്കണം|kodukkanundu|kodukkanam)", {"topic": "payments"}),
    (r"(അനങ്ങാത്ത|പതുക്കെ പോകുന്ന|പോകാത്ത)( സ്റ്റോക്ക്| സാധനങ്ങൾ| ഐറ്റം)?( ഏതാണ്| ഏതൊക്കെ)?", {"topic": "moving", "show": "slow"}),
    (r"(വേഗം|വേഗത്തിൽ) (പോകുന്ന|പോകുന്നത്)( സാധനങ്ങൾ| ഐറ്റം)?( ഏതാണ്| ഏതൊക്കെ)?", {"topic": "moving", "show": "fast"}),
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


_HOW = re.compile(r"(please )?(how (do|can|should) (i|we)|how to|show me how to|steps to|teach me to) (?P<name>.{3,60})")
# "Every supplier name" wants the names; "who did we buy from most" does not.
_NAMES = re.compile(r"\b(list|names?|every|each|all)\b", re.I)
_NOT_NAMES = re.compile(r"\b(spend|spent|total|most|biggest|top|buy|bought|purchases?|amount|how (many|much)|month|week|year)\b", re.I)
_LISTED = {"suppliers": "suppliers", "brokers": "brokers", "stock": "items"}


def quick_plan(text: str) -> dict[str, Any] | None:
    """The report a plain question asks for, or None when the AI has to read it. Only whole-sentence matches count."""
    t = re.sub(r"\s+", " ", re.sub(r"[?.!,]+", " ", _plain((text or "").lower()))).strip()
    if (m := _HOW.fullmatch(t)) and guide_key(m["name"]):
        return {"tool": "report", "args": {"topic": "how_to", "name": guide_key(m["name"])}}
    for pattern, args in (*_QUICK, *_QUICK_ML):
        if m := re.fullmatch(pattern, t):
            named = {"name": v for k, v in m.groupdict().items() if k in ("name", "name2") and v}
            if re.match(r"(on|for|in|at|to|last|this|that|these|those|my|our|all|every|each|it|them|him|her)\b", named.get("name", "")):
                return None  # "the balance of the last bill": the AI knows which one
            return {"tool": "report", "args": {**args, **named}}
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
    "not_saved": ("That is not saved in Harisree. I can show stock, purchases, bills, suppliers, deliveries and payments.", "അത് Harisree-യിൽ സേവ് ചെയ്തിട്ടില്ല. സ്റ്റോക്ക്, പർച്ചേസ്, ബിൽ, സപ്ലയർ, ഡെലിവറി, പേയ്മെന്റ് ഇവ കാണിക്കാം."),
    "outside": ("I only know this shop. Ask me about stock, purchases, suppliers, deliveries or how to use the app.", "എനിക്ക് ഈ കടയിലെ കാര്യങ്ങൾ മാത്രമേ അറിയൂ. സ്റ്റോക്ക്, പർച്ചേസ്, സപ്ലയർ, ഡെലിവറി, ആപ്പ് ഉപയോഗിക്കുന്ന വിധം ഇവ ചോദിക്കാം."),
    "no_delete": ("I cannot delete anything. Open it in the app; the owner can cancel or delete it there.", "എനിക്ക് ഒന്നും ഡിലീറ്റ് ചെയ്യാൻ പറ്റില്ല. ആപ്പിൽ അത് തുറക്കൂ; ഓണർക്ക് അവിടെ നിന്ന് ക്യാൻസൽ ചെയ്യുകയോ ഡിലീറ്റ് ചെയ്യുകയോ ചെയ്യാം."),
    "not_allowed": ("You may not see that. Ask the owner.", "അത് കാണാൻ നിങ്ങൾക്ക് അനുവാദമില്ല. ഓണറോട് ചോദിക്കൂ."),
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


# What the person asks about the page itself: no AI is needed to know which record is open.
_HERE = re.compile(r"(what('?s| is) (this|here|open)( page| item| bill| screen| supplier| broker)?|(explain|tell me about|about) this( page| item| bill| supplier| broker)?|(help|how)( me)? (here|with this page)|what (can|do) i do here|"
                   r"(ഇത്|ഈ പേജ്|ithu|ee page) (എന്താണ്|എന്താ|enthanu|entha)|(ഇവിടെ|ivide) (എന്ത് ചെയ്യണം|എന്താ ചെയ്യേണ്ടത്|enthu cheyyanam))")
_SHARE_HERE = re.compile(r"(please )?(share|send|whatsapp) (this|it|the)( bill| purchase| order| pdf)*( (on|by|in|through) whatsapp| to (the )?(staff|supplier))*|(ഈ (ബിൽ|ബില്ല്|പർച്ചേസ്|ഓർഡർ)|ഇത്|ithu|ee bill)( whatsapp| വാട്സാപ്പിൽ| വാട്സ്ആപ്പിൽ)? (ഷെയർ ചെയ്യൂ|ഷെയർ ചെയ്യ്|അയക്കൂ|അയക്ക്|അയക്കണം|share cheyyu|share cheyyoo|ayakku|ayakkoo|ayakkanam)")
_BARE = re.compile(r"[\s?.!,]+")


def here_plan(text: str, page: dict[str, Any] | None) -> dict[str, Any] | None:
    """"What is this?" becomes the report of the open record, or the guide steps of a page that shows no record."""
    said = _BARE.sub(" ", _plain((text or "").lower())).strip()
    if page and page.get("what") == "bill" and _SHARE_HERE.fullmatch(said):
        return {"tool": "report", "args": {"topic": "bill", "id": page["id"], "show": "share"}}
    if not page or not _HERE.fullmatch(said):
        return None
    if page.get("what"):
        return {"tool": "report", "args": {"topic": page["what"], "id": page["id"]}}
    if page.get("guide") or page.get("topic"):
        return {"tool": "report", "args": {"topic": "how_to", "name": page["guide"]} if page.get("guide") else {"topic": page["topic"]}}
    return None


# The AI's own words are allowed only for these; every figure comes from a report.
FIXED = {"none": "not_saved", "outside": "outside", "not_allowed": "not_allowed"}
_CHECKER = (
    "checker: that answer was NOT shown, because it says something no tool result of this talk says. Call the right tool now, with the right name. "
    "If no tool can know it, reply {\"text\": \"\", \"kind\": \"none\"}. Never repeat the figure."
)


# What this app never keeps. Asked for, the answer is "not saved": not a zero, and not another report.
_NOT_KEPT = re.compile(
    r"\b(profits?|expir(y|es?|ed|ing)|best before|salar(y|ies)|wages?|loans?|bank balance|customers?|electricity|current bill|house rent|labham|laabham|shambalam|sambalam|market (price|rate)s?|sales? (total|today|this|last|figures?|report)|(did|do|have) (we|i) (sell|sold))\b"
    r"|ലാഭം|ശമ്പളം|കസ്റ്റമർ|എക്സ്പയറി|കാലാവധി|ബാങ്ക് ബാലൻസ്|മാർക്കറ്റ് (വില|റേറ്റ്)|ലോൺ", re.I)
_DELETE = re.compile(r"(please |can you |could you )?(delete|erase|wipe)\b(?!d)", re.I)
# The sales tools stay for the pages; nobody enters sales here, so an answer from them would always be a false zero.
NO_ANSWERS_FROM = frozenset({"sales_summary", "recent_sales", "create_sale", "record_sale_payment"})
_ENGLISH = re.compile(r"\b(the|what|when|how|is|are|do|does|did|we|who|which|show|why)\b", re.I)


async def run_agent(
    registry: ToolRegistry,
    ctx: ToolContext,
    planner: Planner | None,
    user_text: str,
    *,
    history: list[dict[str, str]] | None = None,
    max_steps: int = MAX_STEPS,
    card_builders: dict[str, Callable[[ToolContext, dict[str, Any]], Awaitable[dict[str, Any]]]] | None = None,
    answerers: dict[str, Callable[[dict[str, Any], str], str]] | None = None,
    context: dict[str, Any] | None = None,
    reply: str | None = None,
    page: dict[str, Any] | None = None,
    people: Callable[[], Awaitable[list[str]]] | None = None,
) -> AsyncIterator[dict[str, Any]]:
    """``context`` = the words on the screen, the open form and the last actions; ``page`` = the open record, from the database.
    A text event carries ``missing`` when the question could not be answered from the data."""
    tools = [t for t in registry.describe(ctx) if not (answerers and t["name"] in REPLACED_BY_REPORT | NO_ANSWERS_FROM)]
    # Malayalam chosen by the person holds for every answer; otherwise the answer follows the question.
    lang = "ml" if reply == "ml" else detect_lang(user_text)
    # Earlier turns of this chat (text only), so "the 1KG one" or "yes, 20" can refer back to what was asked.
    prior = [{"role": h["role"], "content": h["content"][:600]} for h in (history or [])[-8:]]
    seen = [{"role": "page", "content": _clip(for_ai(page))}] if page else []
    seen += [{"role": "screen", "content": _clip(context)}] if context else []
    messages: list[dict[str, Any]] = [*prior, *seen, *([{"role": "language", "content": "ml"}] if reply == "ml" else []), {"role": "user", "content": user_text}]

    if answerers and _NOT_KEPT.search(user_text) and len(user_text.split()) <= 14 and quick_plan(user_text) is None and not (context or {}).get("form"):
        yield {"type": "text", "text": words("not_saved", lang), "missing": "none"}
        yield {"type": "done"}
        return
    if answerers and _DELETE.match(user_text.strip()) and not (context or {}).get("form"):
        yield {"type": "text", "text": words("no_delete", lang)}
        yield {"type": "done"}
        return
    facts = Facts()
    facts.hear(user_text)
    for h in prior:  # what the assistant said before was checked then
        facts.hear(h["content"]) if h["role"] == "user" else facts.add(h["content"])
    known = False  # a database result, the open record, or the person's own form and actions
    # What the person typed and did is true about their form; the other words on the screen are never the source of a figure.
    for own in ((page or {}).get("record"), (context or {}).get("form"), (context or {}).get("did")):
        if own:
            facts.add(own)
            known = True

    async def true(text: str, kind: str) -> bool:
        if kind == "hello":
            return len(text) <= 200 and Facts().check(text) == "ok"
        if kind == "ask" and "?" not in text:
            return False
        if kind != "ask" and not known and not (text.rstrip().endswith("?") or numbers(text)):
            return False  # a statement with nothing behind it
        if facts.check(text) != "ok":
            return False
        return kind == "ask" or facts.check(text, people=await people() if people else None) == "ok"

    quick = (quick_plan(user_text) or here_plan(user_text, page)) if answerers else None
    said: list[str] = []  # the server's own sentences for the reports of this turn
    corrected = lied = False
    for _ in range(max_steps):
        try:
            step, quick = (quick or await planner(messages, tools)), None  # type: ignore[misc]
        except Exception:  # provider down, bad JSON, timeout: never leak internals
            yield {"type": "text", "text": words("unreachable", lang)}
            yield {"type": "done"}
            return
        step = step if isinstance(step, dict) else {}
        many = step.get("tools") if isinstance(step.get("tools"), list) else None
        calls = [c for c in (many or [step])[:3] if isinstance(c, dict) and c.get("tool")]
        if not calls:
            text, kind = str(step.get("text") or "").strip(), str(step.get("kind") or "answer").strip().lower()
            if kind in FIXED and not said:
                yield {"type": "text", "text": words(FIXED[kind], lang), **({"missing": kind} if kind != "not_allowed" else {})}
                yield {"type": "done"}
                return
            if said and (not text or kind in FIXED):
                text = " ".join(said)
            elif not text:
                text = words("nothing", lang)
            elif not await true(text, kind):
                if said:
                    text = " ".join(said)  # the report's own sentence is always right
                elif not lied:
                    lied = True
                    messages += [{"role": "assistant", "content": text[:600]}, {"role": "tool", "name": "checker", "content": _CHECKER}]
                    continue
                else:
                    yield {"type": "text", "text": words("not_saved", lang), "missing": "unchecked"}
                    yield {"type": "done"}
                    return
            if lang == "ml" and not re.search(r"[\u0D00-\u0D7F]", text):
                # A Malayalam question never ends in English: the report's own sentence, or the AI writes it once more.
                if said:
                    text = " ".join(said)
                elif not corrected:
                    corrected = True
                    messages += [{"role": "assistant", "content": text[:600]}, {"role": "language", "content": "ml: write that answer again in Malayalam script"}]
                    continue
            if lang == "en" and not said and not corrected and re.search(r"[\u0D00-\u0D7F]", text) and _ENGLISH.search(user_text):
                corrected = True
                messages += [{"role": "assistant", "content": text[:600]}, {"role": "tool", "name": "checker", "content": "The question is in English. Write that again in English only."}]
                continue
            yield {"type": "text", "text": text}
            yield {"type": "done"}
            return
        answered, missing, got = 0, "", []
        for call in calls:
            name = str(call["tool"])
            args = call.get("args") if isinstance(call.get("args"), dict) else {}
            if name == "report" and args.get("topic") == "stock" and not args.get("name") and (thing := name_match.thing(user_text)):
                args = {"topic": "item", "name": thing}  # "how much rice" is never the whole warehouse
            if name == "report" and args.get("topic") in _LISTED and not args.get("name") and _NAMES.search(user_text) and not _NOT_NAMES.search(user_text):
                args = {"topic": "lists", "show": _LISTED[args["topic"]]}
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
                facts.add(result)
                known = True
                yield {"type": "tool", "tool": name}
                if name in DATA_CARD_TOOLS and isinstance(result, dict):
                    # The screen draws these answers as cards; the same result still goes to the planner for the spoken/written reply.
                    yield {"type": "data", "tool": name, "data": result}
                if name in (answerers or {}) and isinstance(result, dict):
                    one = answerers[name](result, "ml" if "ml" in (step.get("lang"), call.get("lang")) else lang)  # type: ignore[index]
                    if one:
                        answered += 1
                        if one not in said:
                            said.append(one)
                    missing = missing or ("none" if result.get("missing") else "")
                got.append({"role": "tool", "name": name, "content": _clip(result)})
            except ToolError as e:
                # Unknown / forbidden / bad-argument: tell the model so it can recover.
                detail = str(e)
                got.append({"role": "tool", "name": name, "content": "error: " + e.code + (f" - {detail}" if detail and detail != e.code else "")})
        if answered and answered == len(calls) and not step.get("more"):
            # The server already wrote the sentences from the same numbers: no second AI call.
            yield {"type": "text", "text": " ".join(said), **({"missing": missing} if missing else {})}
            yield {"type": "done"}
            return
        messages += got
    yield {"type": "text", "text": " ".join(said) or words("simpler", lang)}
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
            "Reply with ONE JSON object only: either {\"tool\": name, \"args\": {...}, \"lang\": \"en\" or \"ml\"} to use a tool, or {\"text\": answer, \"kind\": kind} when no tool is needed. "
            "For two questions in one message use {\"tools\": [{\"tool\": name, \"args\": {...}}, ...], \"lang\": ...} with one entry for each, three at most. "
            "Add \"more\": true to a tool step only when you must read its result before another step. "
            "For any question about stock, purchases, spend, suppliers, brokers, deliveries, prices, what was sold or what to order, use the report tool: the app shows the answer itself. Never invent numbers and never answer a data question from memory. "
            "kind says what the text is: \"ask\" = one question back to the user, ending in ?; \"hello\" = a greeting or thanks, with no facts; \"none\" = the shop's data cannot have it (sales are not written here, nor forecasts, opinions or future prices), leave text empty; "
            "\"outside\" = not about this shop or app (news, market price, general knowledge, advice on other things), leave text empty; \"not_allowed\" = a tool answered forbidden, leave text empty; \"answer\" = only words from a tool result or page message above. "
            "Every figure, date, name and status is checked against the tool results and thrown away when it is not there. If someone says just guess, do not. "
            "How something is done in the app: report topic how_to, never from your own knowledge. "
            "A message with role page is the record that is open, from the database: for 'this', call report with its topic (what) and id. "
            "lang and the language of text follow the user's latest message: English message -> English reply; Malayalam message, also when typed in English letters -> Malayalam reply (Malayalam script), the simple spoken Malayalam of Kerala shops, not bookish. Tool names and item names stay as they are. "
            + ("THIS PERSON CHOSE MALAYALAM: lang is always \"ml\" and text is always in Malayalam script, even when the message is in English. " if malayalam else "")
            + f"The latest message is in {'Malayalam' if detect_lang(asked) == 'ml' else 'English (unless its words are Malayalam in English letters)'}. "
            "Earlier turns are in the conversation: when the user answers your question (for example picks one of the items you listed), combine it with what they asked before (quantity, action) and call the tool; do not forget the original request. "
            "A message with role screen has the words on the page, the purchase form that is open, and did = what the user did last, newest at the end. Use the words only to know what the user points at, never as a figure. Answer 'why did it not save' or 'what did I change' from did. When a form is open and the user adds or changes something, call the same tool again with ALL its values plus the change. "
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
