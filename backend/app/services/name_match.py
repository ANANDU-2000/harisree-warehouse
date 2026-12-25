"""Finds an item, supplier or broker from a spoken or typed name: by meaning (sugar = panchasara = പഞ്ചസാര), by sound and by size.

``find`` gives the exact row, the rows that have every word said, and the close ones. A guess from spelling is only ever "close":
it is offered, never taken.
"""
from __future__ import annotations

import re
import uuid
from functools import lru_cache
from typing import Any, NamedTuple

from rapidfuzz import fuzz

Row = tuple[uuid.UUID, str]
NEAR = 0.72  # of 1: a word this close to one in a name is worth offering

_CONS = dict(zip("കഖഗഘങചഛജഝഞടഠഡഢണതഥദധനപഫബഭമയരറലളഴവശഷസഹ", "k k g g ng ch ch j j nj t t d d n th th d d n p f b b m y r r l l zh v sh sh s h".split(), strict=True))
_SIGN = dict(zip("ാിീുൂൃെേൈൊോൌൗ", "a i i u u ri e e ai o o au au".split(), strict=True))
_FREE = dict(zip("അആഇഈഉഊഋഎഏഐഒഓഔ", "a a i i u u ri e e ai o o au".split(), strict=True))
_END = {"ൻ": "n", "ൺ": "n", "ർ": "r", "ൽ": "l", "ൾ": "l", "ൿ": "k", "ം": "m", "ഃ": "h"}
_LETTERS = dict(zip("എ ബി സി ഡി ഇ എഫ് ജി എച്ച് ഐ ജെ കെ എൽ എം എൻ ഒ പി ക്യു ആർ എസ് ടി യു വി ഡബ്ല്യു എക്സ് വൈ സെഡ്".split(), "abcdefghijklmnopqrstuvwxyz", strict=True))
_CASE = ("യുടെ", "യ്ക്ക്", "യിൽ", "ന്റെ", "ക്ക്", "യും", "ും")

# One line = one thing. The shop's list uses Malayalam names in English letters; people say either.
_SAME = """
sugar|suger|shugar|sugr|panchasara|panjasara|പഞ്ചസാര|chini
bellam|jaggery|sharkara|sarkkara|chakkara|vellam|ശർക്കര|ബെല്ലം|വെല്ലം|ചക്കര
uzhunnu|urad|urad dal|uzhunnu parippu|ഉഴുന്ന്|ഉഴുന്നുപരിപ്പ്
thuvara|toor|toor dal|tur dal|thuvara parippu|തുവര|തുവരപ്പരിപ്പ്
cherupayar|green gram|moong|ചെറുപയർ|പച്ചപ്പയർ
cheruparippu|moong dal|ചെറുപരിപ്പ്
vanpayar|cowpea|red beans|വൻപയർ
kadala|chana|gram|chickpea|കടല
kadalaparippu|chana dal|gram dal|bengal gram dal|കടലപ്പരിപ്പ്
greenpeas|green peas|peas|ഗ്രീൻപീസ്
malli|coriander|മല്ലി
manjal|turmeric|മഞ്ഞൾ
mulaku|mulagu|chilli|chilly|chili|മുളക്
kurumulaku|pepper|black pepper|കുരുമുളക്
jeerakam|cumin|jeera|ജീരകം
perinjeerakam|perumjeerakam|fennel|sombu|saunf|പെരുംജീരകം
kaduku|mustard|കടുക്
uluva|fenugreek|methi|ഉലുവ
ellu|sesame|എള്ള്
kappalandi|kappalandy|nilakkadala|peanut|groundnut|കപ്പലണ്ടി|നിലക്കടല
kismis|kishmish|raisin|raisins|munthiri|unakkamunthiri|കിസ്മിസ്|മുന്തിരി
andiparippu|cashew|cashewnut|kasuvandi|അണ്ടിപ്പരിപ്പ്|കശുവണ്ടി
badam|almond|ബദാം
elakka|elakkaya|cardamom|ഏലക്ക|ഏലക്കായ
grampoo|karayambu|clove|cloves|ഗ്രാമ്പൂ
pachari|raw rice|പച്ചരി
puzhukkalari|boiled rice|പുഴുക്കലരി
ari|rice|അരി
matta|മട്ട
biri|biri rice|biririce|biriyani|biryani|biryani rice|biriyani ari|ബിരിയാണി|ബിരിയാണി അരി
kaima|കൈമ
aval|avil|poha|beaten rice|അവൽ|അവിൽ
rava|sooji|suji|semolina|റവ
maida|മൈദ
atta|ആട്ട
gothambu|godhambu|wheat|ഗോതമ്പ്
enna|oil|എണ്ണ
velichenna|coconut oil|വെളിച്ചെണ്ണ
uppu|salt|ഉപ്പ്
puli|tamarind|പുളി
kolpuli|കോൽപുളി
kalkandam|kalkand|sugar candy|കൽക്കണ്ടം
theyila|tea|chaya|chayapodi|തേയില|ചായപ്പൊടി
kappi|coffee|കാപ്പി|കാപ്പിപ്പൊടി
urulakizhangu|potato|ഉരുളക്കിഴങ്ങ്
savala|onion|സവാള
cholam|corn|maize|ചോളം
barli|barley|ബാർലി
puttupodi|puttu|puttu podi|പുട്ടുപൊടി
pappadam|papad|പപ്പടം
unda|ഉണ്ട
loose|ലൂസ്
broken|nuruk|nuruku|നുറുക്ക്
"""
_DROP = {"kg", "kgs", "kilo", "kilogram", "bag", "bags", "chakku", "chak", "sack", "sacks", "of", "the", "item", "and", "ചാക്ക്", "ചാക്ക", "ചാക്കു", "ബാഗ്", "കിലോ", "കിലോഗ്രാം"}


def latin(text: str) -> str:
    """Malayalam letters as they sound, in English letters."""
    out, i, t = [], 0, text.replace("\u200d", "").replace("\u200c", "").replace("ംഗ", "ങ്ഗ").replace("ംക", "ങ്ക").replace("ന്റ", "ന്ട").replace("റ്റ", "ട്ട").replace("ഞ്ഞ", "ഞ").replace("ക്യാ", "കാ")
    while i < len(t):
        c = t[i]
        if c in _CONS:
            nxt = t[i + 1] if i + 1 < len(t) else ""
            out.append(_CONS[c])
            if nxt == "്":
                i += 1
            elif nxt in _SIGN and nxt:
                out.append(_SIGN[nxt])
                i += 1
            else:
                out.append("a")
        else:
            out.append(_FREE.get(c) or _END.get(c) or _SIGN.get(c) or ("" if c == "്" else c))
        i += 1
    return "".join(out)


@lru_cache(maxsize=20_000)
def sound(word: str) -> str:
    """How a word sounds, whichever way it is spelled: thuvara = tuvara = തുവര, sree = shri."""
    w = latin(word.lower())
    if re.search(r"\d", w):
        return w
    w = re.sub(r"^(shree|shri|sree)$", "sri", w)
    w = re.sub(r"(?<=[bcdfgkpstz])le$", "il", w)  # apple, eagle: as they are said
    for a, b in (("chch", "ch"), ("tch", "ch"), ("zh", "l"), ("sh", "s"), ("ph", "f"), ("bh", "b"), ("th", "t"), ("dh", "d"), ("kh", "k"), ("gh", "g"), ("ck", "k"), ("nj", "nch"), ("ng", "nk"),
                 ("aa", "a"), ("ee", "i"), ("oo", "u"), ("ou", "u"), ("ai", "i"), ("ea", "i"), ("au", "o"), ("x", "ks")):
        w = w.replace(a, b)
    w = re.sub(r"c(?=[eiy])", "s", w.replace("ch", "C"))
    w = w.translate(str.maketrans("qcwzfgdbjy", "kkvspktpCi")).replace("h", "")
    w = re.sub(r"(.)\1+", r"\1", w)
    return (re.sub(r"[aeiou]+$", "", w) if len(w) > 3 else w) or w


def _bones(s: str) -> str:
    return re.sub(r"[aeiou]", "", s)


def _tokens(text: str) -> list[str]:
    t = re.sub(r"(?<=\d)(?=[^\W\d_])|(?<=[^\W\d_])(?=\d)", " ", str(text or "").lower().replace("\u200d", "").replace("\u200c", ""))
    raw = re.findall(r"\d+(?:\.\d+)?|(?:[^\W\d_]|[\u0d00-\u0d7f])+", t)
    spoken = [_LETTERS.get(w) for w in raw]
    out: list[str] = []
    run = ""  # "A S", "A.S." and "എ എസ്" are one word: as
    for i, w in enumerate(raw):
        beside = (i > 0 and (spoken[i - 1] or len(raw[i - 1]) == 1)) or (i + 1 < len(raw) and (spoken[i + 1] or len(raw[i + 1]) == 1))
        letter = w if len(w) == 1 and w.isascii() and w.isalpha() else spoken[i] if beside else None
        if letter:
            run += letter
            continue
        if run:
            out.append(run)
            run = ""
        out.append(w)
    return out + ([run] if run else [])


_GROUP: dict[str, int] = {}
_PHRASE: dict[tuple[str, ...], str] = {}
for _n, _line in enumerate(_SAME.strip().splitlines()):
    for _a in _line.split("|"):
        _p = tuple(_tokens(_a))
        if len(_p) > 1:
            _PHRASE[tuple(sound(x) for x in _p)] = "".join(_p)
        _GROUP.setdefault(sound("".join(_p)), _n)


class Name(NamedTuple):
    words: tuple[str, ...]
    numbers: frozenset[str]


@lru_cache(maxsize=20_000)
def read(text: str) -> Name:
    toks = _tokens(text)
    nums = frozenset(f"{float(w):g}" for w in toks if w[0].isdigit())
    words = [w for w in toks if not w[0].isdigit() and w not in _DROP]
    out: list[str] = []
    i = 0
    while i < len(words):
        for size in (3, 2):
            part = words[i:i + size]
            if len(part) == size and (one := _PHRASE.get(tuple(sound(x) for x in part))):
                out.append(one)
                i += size
                break
        else:
            out.append(words[i])
            i += 1
    return Name(tuple(out), nums)


@lru_cache(maxsize=200_000)
def _alike(a: str, b: str) -> float:
    """1 = the same word, or the same thing by another name. Less = only close."""
    if a == b:
        return 1.0
    x, y = sound(a), sound(b)
    ga, gb = _GROUP.get(x), _GROUP.get(y)
    if ga is not None and ga == gb:
        return 1.0
    if a[-1:] >= "\u0d00":
        for end in _CASE:
            if a.endswith(end) and len(a) > len(end) + 1:
                return _alike(a[: -len(end)], b)
    if ga is not None and gb is not None:
        return 0.0  # two known things are two things
    if x == y and (min(len(a), len(b)) > 3 or a.isascii() != b.isascii()):
        return 1.0
    if min(len(latin(a)), len(latin(b))) <= 3:
        # Short words and initials must be the same. One wrong letter of three is still worth offering.
        return 0.6 if len(a) == len(b) == 3 and fuzz.ratio(a, b) > 66 else 0.0
    r = fuzz.ratio(x, y) / 100
    if r >= 0.75 and len(_bones(x)) >= 4 and x[0] == y[0] and _bones(x) == _bones(y):
        return 1.0  # only a vowel is different: jayalalita, jeyalalitha
    if len(x) >= 3 and (y.startswith(x) or x.startswith(y)):
        return max(r, 0.85)
    return r if r >= NEAR else 0.0


def _same(a: str, b: str) -> bool:
    x, y = sound(a), sound(b)
    return x == y or (_GROUP.get(x) is not None and _GROUP.get(x) == _GROUP.get(y))


def _score(q: Name, n: Name) -> tuple[bool, float, int]:
    """(every word is there, how well, words of the name that were not said)."""
    if not q.words:
        return bool(q.numbers) and q.numbers <= n.numbers, 1.0 if q.numbers <= n.numbers else 0.0, len(n.words)
    pairs = [a + b for a, b in zip(n.words, n.words[1:], strict=False)]
    got, used, i, full = 0.0, set(), 0, True
    while i < len(q.words):
        best, at = max(((_alike(q.words[i], w), k) for k, w in enumerate(n.words)), default=(0.0, -1))
        step = 1
        if best < 1:
            if i + 1 < len(q.words) and any(_same(q.words[i] + q.words[i + 1], w) for w in n.words):
                best, step = 1.0, 2  # "kadala parippu" for KADALAPARIPPU
                at = next(k for k, w in enumerate(n.words) if _same(q.words[i] + q.words[i + 1], w))
            elif len(q.words[i]) > 3 and any(_same(q.words[i], p) for p in pairs):
                best = 1.0
                at = next(k for k, p in enumerate(pairs) if _same(q.words[i], p))
                used.add(at + 1)
        full = full and best == 1
        got += best * step
        if best:
            used.add(at)
        i += step
    right_size = q.numbers <= n.numbers
    s = got / len(q.words) - (0 if right_size else 0.2)
    return full and right_size, s, len(n.words) - len(used)


class Found(NamedTuple):
    exact: Row | None
    full: list[Row]
    near: list[Row]


def thing(text: str) -> str | None:
    """The first thing a shop like this sells that the text names (rice, പഞ്ചസാര, uzhunnu), or None."""
    return next((w for w in read(text).words if len(w) > 2 and w not in _PLAIN and w not in {"loose", "broken", "ലൂസ്"} and sound(w) in _GROUP), None)


_PLAIN = frozenset("the and with without for from this that these those what which how much many are was were have has had does did our your all any stock item items bag bags show list tell give say compare who when where why not now today".split())


_SHOP = {"trader", "traders", "trading", "agency", "agencies", "brother", "brothers", "bros", "store", "stores", "company", "co", "enterprise", "enterprises", "mills", "mill", "foods", "sons", "supplier", "broker", "ട്രേഡേഴ്സ്", "ഏജൻസി", "ഏജൻസീസ്"}


def meant(query: Any, near: list[Row]) -> list[Row]:
    """Of the close rows, those an ANSWER may be about: every word said is close to one in the name. "ABC TRADERS" is never KALPAKA TRADERS."""
    words = [w for w in read(str(query or "")).words if w not in _SHOP]
    return [r for r in near if not words or all(any(_alike(w, x) for x in read(r[1]).words if x not in _SHOP) for w in words)]


def find(query: Any, rows: list[Row], limit: int = 5) -> Found:
    said = str(query or "")
    flat = lambda t: re.sub(r"[^\w\u0d00-\u0d7f]+", " ", str(t).lower()).strip()  # noqa: E731
    q = flat(said)
    if not q or not rows:
        return Found(None, [], [])
    same = [r for r in rows if flat(r[1]) == q]
    if len(same) == 1:
        return Found(same[0], same, [])
    want = read(said)
    full, near = [], []
    for r in rows:
        n = read(r[1])
        every, s, extra = _score(want, n)
        if every:
            # Said with a size, or the only words of the name: those come first.
            full.append((extra, len(n.numbers - want.numbers), len(r[1]), r[1], r))
        elif s >= 0.5:
            near.append((-round(s, 2), extra, len(r[1]), r[1], r))
    if not full and not near:  # one letter wrong in a short or odd name
        near = [(-fuzz.ratio(q, flat(r[1])), 0, len(r[1]), r[1], r) for r in rows if fuzz.ratio(q, flat(r[1])) >= 80]
    full.sort(key=lambda x: x[:4])
    near.sort(key=lambda x: x[:4])
    if len(full) > 1 and full[0][:2] == (0, 0) and full[1][:2] != (0, 0):
        return Found(full[0][-1], [x[-1] for x in full], [])  # the whole name was said, spelled another way
    return Found(None, [x[-1] for x in full], [x[-1] for x in near[:limit]])
