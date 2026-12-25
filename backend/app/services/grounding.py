"""The truth check: a figure may only be said when it stands in a database result of this talk.

Every number of a sentence is read, also when it is a word ("twelve", "പന്ത്രണ്ട്"), with its unit and with the item or
person the sentence names. It must be in a result, belong to that item or person, and have the same unit.
``web/src/features/advisor/grounded.ts`` does the same for the live voice. Both must pass ``tests/grounding_cases.json``.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, NamedTuple

# ------------------------------------------------------------------ number words

_EN = {w: i for i, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split())}
_EN |= {w: i * 10 for i, w in enumerate("twenty thirty forty fifty sixty seventy eighty ninety".split(), 2)}
_BIG = {"hundred": 100, "thousand": 1000, "lakh": 100_000, "lakhs": 100_000, "lac": 100_000, "crore": 10_000_000, "crores": 10_000_000}

# Malayalam numbers are joined words (രണ്ടായിരത്തി = 2 x 1000). Longest first; "x1000" multiplies what stands before it.
_ML: list[tuple[str, tuple[str, int]]] = sorted(
    [(w, ("add", v)) for v, ws in {
        1: "ഒന്ന യൊന്ന ൊന്ന ഒരു", 2: "രണ്ട", 3: "മൂന്ന മൂവ", 4: "നാല നാലു", 5: "അഞ്ച യഞ്ച ഞ്ച അയ്യ യയ്യ യ്യ", 6: "ആറ യാറ ാറ", 7: "ഏഴ യേഴ േഴ", 8: "എട്ട യെട്ട െട്ട", 9: "ഒമ്പത ഒൻപത യൊമ്പത യൊൻപത ൊമ്പത ൊൻപത",
        10: "പത്ത പതിന", 11: "പതിനൊന്ന", 12: "പന്ത്രണ്ട", 13: "പതിമൂന്ന", 14: "പതിനാല", 15: "പതിനഞ്ച പതിനയ്യ", 16: "പതിനാറ", 17: "പതിനേഴ", 18: "പതിനെട്ട", 19: "പത്തൊമ്പത പത്തൊൻപത",
        20: "ഇരുപത", 30: "മുപ്പത", 40: "നാല്പത നാല്പ്പത നാൽപത നാൽപ്പത", 50: "അമ്പത അൻപത അന്പത", 60: "അറുപത", 70: "എഴുപത", 80: "എൺപത എണ്പത എമ്പത", 90: "തൊണ്ണൂറ",
        100: "നൂറ", 200: "ഇരുനൂറ ഇരുന്നൂറ", 300: "മുന്നൂറ മുന്നുറ", 400: "നാനൂറ നാന്നൂറ", 500: "അഞ്ഞൂറ", 600: "അറുനൂറ അറുന്നൂറ", 700: "എഴുനൂറ എഴുന്നൂറ", 800: "എണ്ണൂറ എണ്ണുറ", 900: "തൊള്ളായിര",
    }.items() for w in ws.split()] + [(w, ("x", v)) for v, ws in {1000: "ആയിര ായിര", 100_000: "ലക്ഷ", 10_000_000: "കോടി"}.items() for w in ws.split()],
    key=lambda p: -len(p[0]),
)
_ML_JOIN = re.compile(r"(്|ം|ിന|ി|്റി|റ്റി|്റ|്ത|ത|ത്തി|ത്തിന|ു|്യ|യ)+")
_ML_TAIL = re.compile(r"^[്ംിുാെേോൽൻൾർ]{0,3}(ത്തി|ത്തോളം|ന്|ൽ|നും|നാണ്|യ്ക്ക്|ാണ്|ം|ും|േ|ന്റെ|ിന്റെ|ിന്|ത്തിന്|ത്തിന്റെ|ിൽ|ത്തിൽ|്റി|റ്റി|ഉം)?[്ംിു]{0,2}$")


def _ml_atoms(word: str) -> list[tuple[str, int]] | None:
    """The numbers inside one Malayalam word, or None when it is an ordinary word."""
    w = word.replace("\u200c", "").replace("\u200d", "")
    out: list[tuple[str, int]] = []
    while w:
        hit = next(((p, a) for p, a in _ML if w.startswith(p)), None)
        if hit is None:
            # the shortest joint that leaves a number: ഇരുപത|്തി|യയ്യ|ായിരം
            cut = next((k for k in range(1, min(len(w), 9)) if _ML_JOIN.fullmatch(w[:k]) and any(w.startswith(p, k) for p, _ in _ML)), 0) if out else 0
            if cut:
                w = w[cut:]
                continue
            return out if out and _ML_TAIL.match(w) else None
        out.append(hit[1])
        w = w[len(hit[0]):]
    return out or None


# ------------------------------------------------------------------ units

_UNITS: dict[str, str] = {}
for _u, _ws in {
    "money": "rs rupee rupees inr", "percent": "percent percentage", "kg": "kg kgs kilo kilos kilogram kilograms", "bag": "bag bags sack sacks chakku", "box": "box boxes petti carton cartons", "tin": "tin tins",
    "piece": "piece pieces pcs", "day": "day days", "bill": "purchase purchases bill bills order orders delivery deliveries load loads", "item": "item items product products", "supplier": "supplier suppliers", "broker": "broker brokers",
    "person": "person people staff users", "price": "price prices rate rates", "category": "category categories subcategory subcategories", "month": "month months week weeks year years", "other": "hour hours minute minutes",
}.items():
    _UNITS |= {w: _u for w in _ws.split()}
_UNITS_ML = [(w, u) for u, ws in {
    "money": "രൂപ", "percent": "ശതമാന", "kg": "കിലോ കെജി", "bag": "ചാക്ക ബാഗ", "box": "ബോക്സ പെട്ടി", "tin": "ടിൻ ടിന്ന", "piece": "പീസ", "day": "ദിവസ", "bill": "പർച്ചേസ ബിൽ ബില്ല ലോഡ ഡെലിവറി ഓർഡ", "item": "ഐറ്റ സാധന",
    "supplier": "സപ്ലയ", "broker": "ബ്രോക്ക", "person": "പേര ആള", "month": "മാസ ആഴ്ച വർഷ", "other": "മണിക്കൂ മിനി",
}.items() for w in ws.split()]
_SKIP = {"more", "different", "other", "low", "new", "waiting", "full", "whole", "total", "last", "old", "indian", "active", "pending", "open", "small", "big"}
_MONTHS = {m: i for i, ms in enumerate("jan january|feb february|mar march|apr april|may|jun june|jul july|aug august|sep sept september|oct october|nov november|dec december".split("|"), 1) for m in ms.split()}
_MONTHS_ML = [(w, i) for i, ws in enumerate("ജനുവരി|ഫെബ്രുവരി|മാർച്ച|ഏപ്രിൽ|മേയ് മെയ്|ജൂൺ|ജൂലൈ ജൂലായ്|ഓഗസ്റ്റ ആഗസ്റ്റ|സെപ്റ്റംബ|ഒക്ടോബ|നവംബ|ഡിസംബ".split("|"), 1) for w in ws.split()]

_ML_RUN = "\u0d00-\u0d7f\u200c\u200d"
_TOKEN = re.compile(rf"\d{{4}}-\d\d-\d\d|[A-Za-z]+(?:[-/][A-Za-z\d]+)*[-/]\d[\dA-Za-z]*|\d{{1,2}}:\d\d|\d[\d,]*(?:\.\d+)?|[A-Za-z]+(?:'[a-z]+)?|[{_ML_RUN}]+|[₹%]|@\d+@")


class Num(NamedTuple):
    value: float
    unit: str  # '' = not said
    start: int
    end: int
    near: float  # how far off a rounded figure may be ("14.7 lakh")
    closed: bool  # False = the text stops here, so more of the number or its unit may still come


def _unit_of(t: str) -> str:
    low = t.lower().rstrip(".")
    return _UNITS.get(low, "") or next((u for w, u in _UNITS_ML if t.startswith(w)), "")


def _month_of(t: str) -> int:
    return _MONTHS.get(t.lower(), 0) or next((m for w, m in _MONTHS_ML if t.startswith(w)), 0)


def _atoms(t: str) -> list[tuple[str, float]] | None:
    if t[0].isdigit():
        return [("digits", float(t.replace(",", "")))] if ":" not in t and "-" not in t else None
    low = t.lower()
    if low in _EN:
        return [("add", _EN[low])]
    if low in _BIG:
        return [("x", _BIG[low])]
    return _ml_atoms(t) if "\u0d00" <= t[0] <= "\u0d7f" else None  # type: ignore[return-value]


def numbers(text: str) -> list[Num]:
    toks = [(m.group(), m.start(), m.end()) for m in _TOKEN.finditer(text)]
    out: list[Num] = []
    i = 0
    while i < len(toks):
        t, a, b = toks[i]
        if re.fullmatch(r"\d{4}-\d\d-\d\d", t):
            out.append(Num(int(t[5:7]) * 100 + int(t[8:]), "date", a, b, 0, True))
            i += 1
            continue
        if re.fullmatch(r"\d{1,2}:\d\d", t):
            out.append(Num(int(t.split(":")[0]) % 12 * 100 + int(t[-2:]), "time", a, b, 0, b < len(text)))
            i += 1
            continue
        if t[0].isalpha() and t[0].isascii() and t[-1].isalnum() and re.search(r"[-/]\d", t):  # a bill number: PUR-2026-0008
            tail = re.search(r"(\d+)[A-Za-z]*$", t)
            out.append(Num(float(tail.group(1)) if tail else 0, "code", a, b, 0, b < len(text)))
            i += 1
            continue
        if _atoms(t) is None:
            i += 1
            continue
        total = cur = 0.0
        near, j, end, digits, words_only = 0.0, i, b, False, True
        while j < len(toks):
            tj, aj, bj = toks[j]
            if j > i and not re.fullmatch(r"[\s-]*", text[end:aj]):
                break
            if tj.lower() == "and" and cur + total >= 100 and j + 1 < len(toks) and _atoms(toks[j + 1][0]) and not toks[j + 1][0][0].isdigit():
                j += 1
                end = bj
                continue
            got = _atoms(tj)
            if got is None:
                break
            ok, was = True, (total, cur, near)
            for kind, v in got:
                if kind == "x":
                    if v == 100:
                        cur = (cur or 1) * 100
                    else:
                        near = near * v if near else 0
                        total, cur = total + (cur or 1) * v, 0.0
                elif kind == "digits":
                    if cur or digits and not total:
                        ok = False
                        break
                    cur, digits, words_only = v, True, False
                    dot = tj.find(".")
                    near = 0.5 * 10 ** -(len(tj) - dot - 1) if dot >= 0 else 0
                elif cur == 0 or (cur % 100 == 0 and v < 100) or (cur % 100 >= 20 and cur % 10 == 0 and v < 10):
                    cur += v
                else:
                    ok = False
                    break
            if not ok:
                total, cur, near = was
                break
            j, end = j + 1, bj
        value = total + cur
        if not total:
            near = 0.0  # only "14.7 lakh" may be rounded
        prev = toks[i - 1][0] if i and re.fullmatch(r"[\s.]*", text[toks[i - 1][2]:a]) else ""
        nxt = [toks[k] for k in range(j, min(j + 3, len(toks)))]
        gap = text[end:nxt[0][1]] if nxt else text[end:]
        unit, closed = "", bool(nxt) or bool(re.search(r"[.!?;:]", text[end:]))
        if prev in ("₹",) or prev.lower() in ("rs", "inr"):
            unit = "money"
        elif nxt and re.fullmatch(r"[\s-]*", gap):
            n0 = nxt[0][0]
            if n0.lower() in ("st", "nd", "rd", "th"):
                nxt = nxt[1:]
                n0 = nxt[0][0] if nxt else ""
            if n0.lower() == "of" and len(nxt) > 1 and _month_of(nxt[1][0]):
                n0 = nxt[1][0]
            if n0 == "%":
                unit = "percent"
            elif n0 and _month_of(n0) and value <= 31:
                unit, value = "date", _month_of(n0) * 100 + value
            elif n0:
                unit = _unit_of(n0)
                if not unit and n0.lower() in _SKIP:
                    unit, closed = (_unit_of(nxt[1][0]), closed) if len(nxt) > 1 else ("", closed and bool(re.search(r"[.!?;:]", text[end:])))
        if not unit and prev and (m := _month_of(prev)) and value <= 31:
            unit, value = "date", m * 100 + value
        if not unit and 2020 <= value <= 2039 and not words_only:
            unit = "year"
        article = words_only and value == 1  # "one", "a", "ഒരു"
        if not (article and unit != "money"):
            out.append(Num(value, unit, a, end, near, closed))
        i = max(j, i + 1)
    return out


# ------------------------------------------------------------------ what the results say

@dataclass(slots=True)
class Fact:
    value: float
    unit: str
    owners: frozenset[str]


_NAME_KEYS = ("name", "item", "supplier", "broker", "about", "counted_item")
_SIZE = re.compile(r"\s*\d+(?:\.\d+)?\s*(?:KGS?|GMS?|GRAMS?|LTRS?|ML|L|G|PCS)\b\.?", re.I)
_MONEY_KEY = re.compile(r"amount|total_purchase|total$|rate|cost|price|spend|paid|balance|due_amount|profit|landing|selling", re.I)
_PERCENT_KEY = re.compile(r"percent|^change$|^share$|^tax$|^discount$", re.I)


def _norm(s: str) -> str:
    return re.sub(r"[^0-9a-z\u0d00-\u0d7f]+", " ", s.lower()).strip()


def _base(s: str) -> str:
    return _norm(_SIZE.sub(" ", s)) or _norm(s)


class Facts:
    """Everything the database answered in this talk."""

    def __init__(self) -> None:
        self.facts: list[Fact] = []
        self.said: set[float] = set()  # numbers the person said
        self.names: dict[str, str] = {}  # full name -> name without its size
        self.text = ""

    def __bool__(self) -> bool:
        return bool(self.facts or self.names)

    def hear(self, text: str) -> None:
        """The person's own words: their number may come back in a question, or as "not 200"."""
        self.said |= {n.value for n in numbers(text)}
        self.text += " " + _norm(text)

    def add(self, obj: Any) -> None:
        self._names(obj)
        self._walk(obj, frozenset(), "")

    def _names(self, obj: Any) -> None:
        if isinstance(obj, list):
            for x in obj:
                self._names(x)
        elif isinstance(obj, dict):
            for k in (*_NAME_KEYS, *(("title", "label") if obj.keys() & {"id", "to", "sub"} else ())):
                v = obj.get(k)
                if isinstance(v, str) and len(_base(v)) > 2 and not _norm(v).isdigit():
                    self.names.setdefault(_norm(v), _base(v))
            for v in obj.values():
                self._names(v)

    def _owners(self, text: str) -> frozenset[str]:
        return frozenset(self._named(_norm(text)))

    def _named(self, normal: str) -> set[str]:
        """The names a text speaks of. With its size said ("sugar 50 kg") only that one, without it every size."""
        padded, tight = f" {normal} ", normal.replace(" ", "")
        exact = {n for n in self.names if n.replace(" ", "") in tight and f" {self.names[n].split(' ')[0]}" in padded}
        bases = {self.names[n] for n in exact if self.names[n] != n}
        return exact | {n for n, b in self.names.items() if b not in bases and f" {b} " in padded}

    def _put(self, v: float, unit: str, owners: frozenset[str]) -> None:
        self.facts.append(Fact(abs(v), unit, owners))

    def _walk(self, obj: Any, owners: frozenset[str], key: str) -> None:
        if isinstance(obj, dict):
            strings = " ; ".join(v for k, v in obj.items() if isinstance(v, str) and k in (*_NAME_KEYS, "title", "label", "sub", "note"))
            mine = self._owners(strings) or owners
            kind, unit = str(obj.get("kind") or ""), str(obj.get("unit") or "")
            words = [w for w in re.split(r"[^A-Za-z]+", unit) if w]
            said_unit = "" if kind == "money" else next((u for w in words if (u := _unit_of(w))), "")
            label = next((u for w in re.split(r"[^A-Za-z]+", str(obj.get("label") or "")) if (u := _unit_of(w))), "")
            for k, v in obj.items():
                if isinstance(v, bool) or v is None:
                    continue
                if isinstance(v, (int, float)):
                    u = "percent" if _PERCENT_KEY.search(k) else "money" if kind == "money" else said_unit or label if k in ("value", "qty", "max") else "money" if _MONEY_KEY.search(k) else said_unit if unit else ""
                    self._put(float(v), u, mine)
                else:
                    self._walk(v, mine, k)
        elif isinstance(obj, list):
            for x in obj:
                self._walk(x, owners, key)
        elif isinstance(obj, (int, float)) and not isinstance(obj, bool):
            self._put(float(obj), "percent" if _PERCENT_KEY.search(key) else "", owners)
        elif isinstance(obj, str) and obj and key not in ("id", "to", "icon", "tone"):
            self.text += " " + _norm(obj)
            for part in _sentences(obj):
                who = self._owners(part) or owners
                for n in numbers(self._mask(part)[0]):
                    self._put(n.value, n.unit, who)
            for m in _SIZE.finditer(obj):
                for n in numbers(m.group()):
                    self._put(n.value, n.unit, frozenset())

    def _mask(self, text: str) -> tuple[str, dict[str, str]]:
        """Names out of the way, so "SUGAR 50KG" is not read as fifty kilos and an "and" inside a name splits nothing."""
        found: dict[str, str] = {}
        for full in sorted(self.names, key=len, reverse=True):
            words = [re.escape(w) for w in re.findall(r"[a-z\u0d00-\u0d7f]+|\d+", full)]
            if not words:
                continue
            pat = re.compile(r"(?<![0-9A-Za-z\u0d00-\u0d7f])" + r"[^0-9A-Za-z\u0d00-\u0d7f@]*".join(words) + r"(?![0-9A-Za-z])", re.I)

            def put(_m: re.Match[str], full: str = full) -> str:
                mark = f"@{len(found)}@"
                found[mark] = full
                return mark

            text = pat.sub(put, text)
        return text, found

    # -------------------------------------------------------------- the check

    def _holds(self, n: Num, named: set[str], loose_unit: bool) -> bool:
        for f in self.facts:
            same = abs(f.value - n.value) <= max(n.near, 0.005) or (f.unit not in ("date", "time", "code") and n.value == int(n.value) and int(f.value + 0.5) == n.value)
            if not same:
                continue
            fu, nu = f.unit, n.unit
            if fu == "code":
                if nu not in ("", "code", "bill"):
                    continue
            elif not (loose_unit or not fu or not nu or fu == nu or {fu, nu} == {"price", "money"} or {fu, nu} == {"price", "item"}):
                continue
            elif nu in ("date", "time", "percent", "money") and fu != nu and not (fu == "" and nu in ("percent", "money")) and not (fu == "price" and nu == "money"):
                continue
            if named and f.owners and not (named & f.owners):
                continue
            return True
        return False

    def check(self, text: str, *, final: bool = True, people: list[str] | None = None) -> str:
        """'ok', 'bad', or 'wait' when the text stops in the middle of a number (only while it is still being spoken)."""
        waiting = False
        parts = _sentences(text)
        for k, sentence in enumerate(parts):
            open_ = not final and k == len(parts) - 1
            masked, found = self._mask(sentence)
            asks = sentence.rstrip().endswith("?")
            allnamed = {full for full in found.values()} | self._named(_norm(sentence))
            if people and not asks and not open_ and self._strange(sentence, people):
                return "bad"
            clauses = re.split(r",(?!\d)|;| and | but |(?<=\s)എന്നാൽ|(?<=\s)പക്ഷേ", masked)
            for c, clause in enumerate(clauses):
                here = {found[m] for m in re.findall(r"@\d+@", clause)} | self._named(_norm(re.sub(r"@\d+@", " ", clause)))
                tail = open_ and c == len(clauses) - 1
                for n in numbers(clause):
                    if n.unit in ("year", "other") or (not n.unit and n.value <= 3 and n.closed):
                        continue
                    still = tail and not n.closed and not clause[n.end:].strip()
                    if self._holds(n, here or allnamed, still):
                        waiting = waiting or still  # "forty" may become "forty thousand"
                        continue
                    if n.value in self.said and (asks or n.unit in ("day", "date", "month") or _NOT.search(sentence)):
                        continue
                    if still or (open_ and n.value in self.said):
                        waiting = True
                        continue
                    return "bad"
        return "wait" if waiting else "ok"

    def _strange(self, sentence: str, people: list[str]) -> bool:
        """A supplier or broker of the shop is named, but no result and no word of the person spoke of them."""
        s, known = f" {_norm(sentence)} ", f" {self.text} "
        return any(f" {p} " in s and f" {p} " not in known for p in (_norm(x) for x in people) if len(p) > 3)


_NOT = re.compile(r"\b(not|no|cannot|can't|don't|isn't|aren't)\b|ഇല്ല|അല്ല|പറ്റില്ല", re.I)


def _sentences(text: str) -> list[str]:
    return [p for p in re.split(r"(?<=[!?;\n])\s*|(?<=[^\s\d]\.)\s+|(?<=\d\.)\s+(?=[A-Z\u0d00-\u0d7f])", text) if p and p.strip()]


def numbers_are_grounded(text: str, facts: Any) -> bool:
    """Every number of the text stands in the facts, for the right name and in the right unit."""
    f = Facts()
    f.add(facts)
    return f.check(text) == "ok"
