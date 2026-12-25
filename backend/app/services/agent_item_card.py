"""New items by voice, chat or notebook photo: one item, or a group saved together or not at all.

The words are only a draft. This file matches names, warns of a similar item that is already there, asks for what the
unit needs, and says it all back. Nothing is saved before Save or a spoken yes. Rates exist only for people who may see them.
"""
from __future__ import annotations

import re
import uuid
from collections import Counter
from typing import Any

from fastapi import HTTPException
from rapidfuzz import fuzz
from sqlalchemy import func, select

from app.models import CatalogItem, CategoryType, ItemCategory, TradePurchase
from app.models.contacts import Broker
from app.models.trade_purchase import TradePurchaseLine
from app.services import agent_actions as A
from app.services.agent_purchase_card import MALAYALAM_UNITS, _english, _f, _issue, _resolve, _sounds, _supplier_rows, _uuid
from app.services.staff_view import should_redact_financials
from app.services.text_clean import clean_name
from app.services.tool_registry import ToolContext, ToolError

MAX_LINES = 40
UNITS = ("bag", "kg", "box", "tin", "piece")
_UNIT_WORDS = {"bags": "bag", "sack": "bag", "chakku": "bag", "boxes": "box", "carton": "box", "petti": "box", "tins": "tin", "pieces": "piece", "pcs": "piece", "packet": "piece", "kilo": "kg", "kgs": "kg", **MALAYALAM_UNITS}
_WEIGHT = re.compile(r"(\d+(?:\.\d+)?)\s*(kgs?|kilos?|ltrs?|litres?|liters?|l)\b", re.I)
SAME = 90  # of 100: spellings this close are asked about
NEAR = 60  # close enough to take the usual subcategory from
SHARED = ("supplier", "broker")
FIELDS = ("name", "unit", "size", "size_unit", "buy", "sell", "basis", "sell_basis", "reorder", "hsn", "tax", "is_new", "no_size")


def may_see_rates(ctx: ToolContext) -> bool:
    return not should_redact_financials(ctx.role)


def unit_of(v: Any) -> str | None:
    u = str(v or "").strip().lower()
    u = _UNIT_WORDS.get(u, u)
    return u if u in UNITS else None


def _sizes(name: str) -> list[re.Match[str]]:
    return [m for m in _WEIGHT.finditer(name or "") if float(m.group(1)) > 0]


def weight_in(name: str) -> float | None:
    """The last size counts: OIL 1L 25KG is a bag of 25 kg."""
    found = _sizes(name)
    return float(found[-1].group(1)) if found else None


def core(name: str) -> str:
    """The name without its size, spelled one way, to compare with."""
    return " ".join(sorted(_sounds(_WEIGHT.sub(" ", _english(name)))))


def _g(v: float) -> str:
    return f"{v:g}"


def _full_name(name: str, unit: str | None, size: float | None, size_unit: str) -> tuple[str, float | None]:
    """SUGAR + 50 becomes SUGAR 50KG, the way items are named here. A size said later replaces the one in the name."""
    said = weight_in(name)
    if unit not in ("bag", "tin"):
        return name, size
    if size is None:
        return name, said
    if said is None:
        return f"{name} {_g(size)}{'LTR' if size_unit == 'litre' else 'KG'}".strip(), size
    found = _sizes(name)
    if all(abs(float(m.group(1)) - size) > 0.0005 for m in found):
        return f"{name[:found[-1].start(1)]}{_g(size)}{name[found[-1].end(1):]}", size
    return name, size


def with_size(name: str, unit: str | None, size: float | None) -> str:
    """The name as it would be saved, to look for it."""
    return _full_name(_english(name), unit, size, "kg")[0]


async def _types(ctx: ToolContext) -> list[tuple[str, str, str, uuid.UUID, uuid.UUID | None]]:
    """(id, subcategory, category, category id, type id). A category without subcategories can be used by itself."""
    rows = (await ctx.db.execute(
        select(ItemCategory.id, ItemCategory.name, CategoryType.id, CategoryType.name).outerjoin(CategoryType, CategoryType.category_id == ItemCategory.id).where(ItemCategory.business_id == A._bid(ctx)).order_by(ItemCategory.name, CategoryType.name)
    )).all()
    return [(str(t or c), tn or cn, cn, c, t) for c, cn, t, tn in rows]


def _find_type(types: list, ident: Any, said: Any) -> dict[str, Any]:
    by_id = {t[0]: t for t in types}
    if str(ident or "") in by_id:
        return {"id": str(ident), "name": by_id[str(ident)][1], "state": "ok", "candidates": []}
    text = str(said or "").strip()
    if not text:
        return {"id": None, "name": "", "state": "missing", "candidates": []}
    want = _sounds(_english(text))
    hits = [t for t in types if _sounds(t[1]) == want] or [t for t in types if want and want <= (_sounds(t[1]) | _sounds(t[2]))]
    if len(hits) == 1:
        return {"id": hits[0][0], "name": hits[0][1], "state": "ok", "candidates": []}
    near = hits or [t for t in sorted(types, key=lambda t: -fuzz.WRatio(text.lower(), t[1].lower())) if fuzz.WRatio(text.lower(), t[1].lower()) >= 70]
    return {"id": None, "name": text, "state": "choose" if near else "missing", "candidates": [{"id": t[0], "name": t[1]} for t in near[:5]]}


def merge(draft: dict[str, Any] | None, said: dict[str, Any]) -> dict[str, Any]:
    """What was just said, on top of what is on the screen. Something said for all lines (supplier, broker, subcategory) goes to all."""
    out = {} if said.get("start_new") else dict(draft or {})
    for k in SHARED:
        if said.get(f"no_{k}"):
            out.pop(k, None)
            out.pop(f"{k}_id", None)
        elif said.get(k):
            out[k] = said[k]
            out.pop(f"{k}_id", None)
    lines = [dict(x) for x in out.get("lines") or [] if isinstance(x, dict)]
    gone: set[int] = set()
    fresh: set[int] = set()
    for new in said.get("lines") or []:
        if not isinstance(new, dict):
            continue
        i = _line_for(lines, new, fresh)
        if new.get("remove"):
            if i is not None:
                gone.add(i)
            continue
        if i is None:
            if len(lines) >= MAX_LINES:
                break
            lines.append({})
            i = len(lines) - 1
            fresh.add(i)
        cur = lines[i]
        if new.get("name") and core(new["name"]) != core(cur.get("name") or ""):
            cur.pop("is_new", None)
            if new.get("size") is None and weight_in(new["name"]) is not None:
                cur.pop("size", None)
        if new.get("unit") and unit_of(new["unit"]) != unit_of(cur.get("unit")):
            for k in ("size", "no_size", "basis", "sell_basis"):
                cur.pop(k, None)
        if new.get("size"):
            cur.pop("no_size", None)
        for k in FIELDS:
            if new.get(k) not in (None, ""):
                cur[k] = new[k]
        if new.get("sell") not in (None, "") and new.get("basis") and not new.get("sell_basis"):
            cur["sell_basis"] = new["basis"]  # "40 and 44 per kg": one word for both prices
        if new.get("subcategory"):
            cur["type"] = new["subcategory"]
            cur.pop("type_id", None)
    lines = [x for j, x in enumerate(lines) if j not in gone]
    if said.get("subcategory"):
        for x in lines:
            x["type"] = said["subcategory"]
            x.pop("type_id", None)
    out["lines"] = lines
    return out


def _line_for(lines: list[dict[str, Any]], new: dict[str, Any], fresh: set[int]) -> int | None:
    n = new.get("line")
    if isinstance(n, (int, float)) and 1 <= int(n) <= len(lines):
        return int(n) - 1
    if not new.get("name"):
        return len(lines) - 1 if lines and not fresh else None
    want, size = core(new["name"]), _f(new.get("size")) or weight_in(new["name"])
    for i, x in enumerate(lines):
        have = _f(x.get("size")) or weight_in(x.get("name") or "")
        if core(x.get("name") or "") == want and (size is None or have is None or abs(size - have) < 0.0005) and not (i in fresh and size is None):
            return i
    return None


async def build(ctx: ToolContext, draft: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]] | None]:
    """(card, rows to save). The rows are None while something is still open."""
    draft = draft if isinstance(draft, dict) else {}
    bid, money = A._bid(ctx), may_see_rates(ctx)
    have = (await ctx.db.execute(select(CatalogItem.id, CatalogItem.name, CatalogItem.category_id, CatalogItem.type_id).where(CatalogItem.business_id == bid, CatalogItem.deleted_at.is_(None)))).all()
    known = [(r[0], r[1], core(r[1]), weight_in(r[1]), str(r[3] or r[2])) for r in have]
    capitals = not have or sum(r[1].isupper() for r in have) * 2 >= len(have)
    types = await _types(ctx)
    issues: list[dict[str, Any]] = []
    if not types:
        issues.append(_issue(None, "type", "There are no subcategories yet. Add one in Catalog first."))

    sup = await _resolve(ctx, await _supplier_rows(ctx), draft.get("supplier_id"), draft.get("supplier"), True)
    brokers = [(r[0], r[1]) for r in (await ctx.db.execute(select(Broker.id, Broker.name).where(Broker.business_id == bid))).all()]
    bro = await _resolve(ctx, brokers, draft.get("broker_id"), draft.get("broker"), True)
    for key, r in (("supplier", sup), ("broker", bro)):
        if r["name"] and r["state"] != "ok":
            issues.append(_issue(None, key, f"Which {key}?" if r["candidates"] else f"No {key} is called {r['name']}. Leave it out, or add it in Contacts first."))

    lines, rows, seen, near_ids = [], [], {}, []
    raw = [x for x in (draft.get("lines") or []) if isinstance(x, dict)][:MAX_LINES]
    for i, x in enumerate(raw):
        unit = unit_of(x.get("unit"))
        size, size_unit = _f(x.get("size")), "litre" if str(x.get("size_unit") or "").lower().startswith("l") else "kg"
        size = size if size and 0 < size <= 1_000_000 else None
        try:
            name = clean_name(_english(str(x.get("name") or "")))[:200]
        except ValueError:
            name = ""
        name = name.upper() if capitals else name
        if name:
            name, size = _full_name(name, unit, size, size_unit)
        bad: list[dict[str, Any]] = []
        same = None
        near: list = []
        if not name:
            bad.append(_issue(i, "name", "What is the item called?"))
        else:
            c, w = core(name), weight_in(name)
            exact = next((k for k in known if k[1].strip().lower() == name.lower()), None)
            near = sorted(((fuzz.token_set_ratio(c, k[2]), k) for k in known), key=lambda t: (-t[0], len(t[1][1])))[:5]
            near = [k for s, k in near if s >= NEAR]
            if exact:
                same = {"id": str(exact[0]), "name": exact[1], "exact": True}
                bad.append(_issue(i, "name", f"{exact[1]} is already in the list."))
            elif not x.get("is_new"):
                alike = [k for k in known if fuzz.ratio(c, k[2]) >= SAME and (w is None or k[3] is None or abs(w - k[3]) < 0.0005)]
                if alike:
                    k = max(alike, key=lambda k: fuzz.ratio(c, k[2]))
                    same = {"id": str(k[0]), "name": k[1], "exact": False}
                    bad.append(_issue(i, "similar", f"Is it the same as {k[1]}?"))
            if name.lower() in seen:
                bad.append(_issue(i, "name", f"Same name as item {seen[name.lower()] + 1}."))
            seen.setdefault(name.lower(), i)
            near_ids += [k[0] for k in near[:3]]
        if unit is None:
            bad.append(_issue(i, "unit", "Is it a bag, box, tin, piece or kg?"))
        no_size = bool(x.get("no_size")) and size is None
        if unit == "bag" and size is None:
            bad.append(_issue(i, "size", "How many kg in one bag?"))
        t = _find_type(types, x.get("type_id"), x.get("type"))
        if t["state"] == "missing" and not t["name"] and near:
            # Where the items with a like name are. When they disagree it is asked, with those as the choices.
            by_id = {q[0]: q for q in types}
            where = [k[4] for k in near if k[4] in by_id]
            top = Counter([w for w in where if by_id[w][1].lower() != "general"] or where).most_common()
            if top and (len(top) == 1 or top[0][1] > top[1][1]):
                t = {**_find_type(types, top[0][0], None), "suggested": True}
            elif top:
                t = {**t, "state": "choose", "candidates": [{"id": w, "name": by_id[w][1]} for w, _ in top[:4]]}
        if t["state"] != "ok" and types:
            bad.append(_issue(i, "type", "Which subcategory?" if not t["name"] else f"Which subcategory is {t['name']}?" if t["candidates"] else f"No subcategory is called {t['name']}. Pick one."))

        buy, sell = (_f(x.get("buy")), _f(x.get("sell"))) if money else (None, None)
        basis = "per_kg" if unit == "bag" and "kg" in str(x.get("basis") or "") else "per_unit"
        sell_basis = ("per_kg" if unit == "bag" and "kg" in str(x.get("sell_basis")) else "per_unit") if x.get("sell_basis") else basis
        for v, what in ((buy, "purchase"), (sell, "selling")):
            if v is not None and not 0 <= v <= 10_000_000:
                bad.append(_issue(i, "buy" if what == "purchase" else "sell", f"Check the {what} rate."))
        per_buy = buy * size if buy and basis == "per_kg" and size else buy
        per_sell = sell * size if sell and sell_basis == "per_kg" and size else sell
        note = "The selling rate is below the purchase rate." if per_buy and per_sell and per_sell < per_buy else None
        tax, reorder = _f(x.get("tax")), _f(x.get("reorder"))
        if tax is not None and not 0 <= tax <= 100:
            bad.append(_issue(i, "tax", "Tax is between 0 and 100."))
        if reorder is not None and not 0 <= reorder <= 999_999_999:
            bad.append(_issue(i, "reorder", "Check the reorder level."))
        lines.append({
            "name": name, "unit": unit, "size": size, "size_unit": size_unit, "no_size": no_size, "type": t, "same": same, "is_new": bool(x.get("is_new")),
            **({"buy": buy, "sell": sell, "basis": basis, "sell_basis": sell_basis if sell else None, "note": note} if money else {}),
            "reorder": reorder, "hsn": (str(x.get("hsn") or "").strip()[:32] or None), "tax": tax, "ref": str(x.get("ref") or "")[:80] or None,
        })
        issues += bad
        if not bad:
            ty = next(q for q in types if q[0] == t["id"])
            rows.append({
                "category_id": str(ty[3]), "type_id": str(ty[4]) if ty[4] else None, "name": name, "default_unit": unit,
                "default_kg_per_bag": size if unit == "bag" else None, "default_items_per_box": size if unit == "box" else None, "default_weight_per_tin": size if unit == "tin" else None,
                "default_landing_cost": round(per_buy, 2) if per_buy else None, "default_selling_cost": round(per_sell, 2) if per_sell else None,
                "hsn_code": lines[-1]["hsn"], "tax_percent": tax, "reorder_level": reorder, "ref": lines[-1]["ref"],
                "default_supplier_ids": [sup["id"]] if sup["id"] else [], "default_broker_ids": [bro["id"]] if bro["id"] else [],
            })
    if not raw:
        issues.append(_issue(None, "name", "What is the new item called?"))
    card = {
        "supplier": sup, "broker": bro, "lines": lines, "issues": issues, "ready": not issues, "money": money,
        "types": [{"id": t[0], "name": t[1] if t[1] == t[2] else f"{t[1]} ({t[2]})"} for t in types[:400]],
        "offer": await _usual(ctx, near_ids, sup, bro), "request_id": str(_uuid(draft.get("request_id")) or uuid.uuid4()),
    }
    return card, rows if card["ready"] else None


async def _usual(ctx: ToolContext, item_ids: list[uuid.UUID], sup: dict[str, Any], bro: dict[str, Any]) -> dict[str, Any]:
    """Who the items with a like name are bought from. Only offered: a link needs a tap or a word."""
    if not item_ids or (sup["name"] and bro["name"]):
        return {}
    from app.services.buying_memory import people

    rows = (await ctx.db.execute(
        select(TradePurchase.supplier_id, TradePurchase.broker_id).join(TradePurchaseLine, TradePurchaseLine.trade_purchase_id == TradePurchase.id)
        .where(TradePurchase.business_id == A._bid(ctx), TradePurchaseLine.catalog_item_id.in_(set(item_ids)), TradePurchase.status.notin_(("deleted", "cancelled", "draft"))).order_by(TradePurchase.purchase_date.desc()).limit(30)
    )).all()
    top = [Counter(r[n] for r in rows if r[n]).most_common(1) for n in (0, 1)]
    s, b = (t[0][0] if t else None for t in top)
    sups, bros = await people(ctx.db, A._bid(ctx), {s}, {b})
    out = {}
    if s in sups and not sup["name"]:
        out["supplier"] = {"id": sups[s]["id"], "name": sups[s]["name"]}
    if b in bros and not bro["name"]:
        out["broker"] = {"id": bros[b]["id"], "name": bros[b]["name"]}
    return out


# ------------------------------------------------------------------ words for the voice

_ASK = {
    "name": ("the item name", "ഐറ്റത്തിന്റെ പേര്"), "unit": ("bag, box, tin, piece or kg", "bag ആണോ box ആണോ tin ആണോ kg ആണോ"), "size": ("how many kg in one bag", "ഒരു bag എത്ര kg"),
    "type": ("the subcategory", "ഏത് subcategory"), "supplier": ("which supplier", "ഏത് supplier"), "broker": ("which broker", "ഏത് broker"), "similar": ("whether it is the same item", "ഇത് അതേ ഐറ്റം ആണോ"),
    "buy": ("the purchase rate", "purchase rate"), "sell": ("the selling rate", "selling rate"), "tax": ("the tax", "tax"), "reorder": ("the reorder level", "reorder level"),
}


def size_words(ln: dict[str, Any]) -> str:
    if not ln["size"]:
        return ln["unit"] or ""
    s = _g(ln["size"])
    return {"bag": f"{s} kg bag", "box": f"box of {s} pieces", "tin": f"{s} {'litre' if ln['size_unit'] == 'litre' else 'kg'} tin"}.get(ln["unit"] or "", ln["unit"] or "")


def _rates(ln: dict[str, Any], ml: bool) -> str:
    from app.services.agent_reports import num

    out = []
    for k, basis, word in (("buy", "basis", "purchase rate"), ("sell", "sell_basis", "selling rate")):
        if ln.get(k):
            per = "per kg" if ln[basis] == "per_kg" or ln["unit"] == "kg" else f"per {ln['unit']}"
            out.append(f"{word} {per} {num(ln[k])} രൂപ" if ml else f"{word} ₹{num(ln[k])} {per}")
    return ", ".join(out)


def tell(card: dict[str, Any]) -> dict[str, Any]:
    """What the voice needs to go on. ``read_back`` is there only when nothing is open."""
    lines = card["lines"]
    out: dict[str, Any] = {
        "items": [{"line": i + 1, "name": ln["name"], "unit": ln["unit"], "size": ln["size"], "subcategory": ln["type"]["name"] or None, "reorder_level": ln["reorder"], **({"rates": _rates(ln, False) or None} if card["money"] else {})} for i, ln in enumerate(lines[:12])],
        "supplier": card["supplier"]["name"] or None, "broker": card["broker"]["name"] or None,
    }
    if card["offer"]:
        out["offer_once"] = {k: f"Items like this usually come from {v['name']}. Link it only if they say so." for k, v in card["offer"].items()}
    asks = [i["field"] for i in card["issues"]]
    open_size = [ln for ln in lines if ln["unit"] in ("box", "tin") and ln["size"] is None and not ln["no_size"]]
    if card["issues"] or open_size:
        fields = list(dict.fromkeys(asks))
        en, ml = [_ASK[f][0] for f in fields if f in _ASK], [_ASK[f][1] for f in fields if f in _ASK]
        if open_size:
            box = open_size[0]["unit"] == "box"
            en.append("how many pieces in one box" if box else "how many kg or litres in one tin")
            ml.append("ഒരു box-ൽ എത്ര എണ്ണം" if box else "ഒരു tin എത്ര kg അല്ലെങ്കിൽ litre")
        out["missing"] = [i["message"] for i in card["issues"]][:8]
        out["ask"] = {"en": "Please tell me " + ", ".join(en) + ".", "ml": ", ".join(ml) + " എന്ന് പറയാമോ?"}
        same = [ln["same"]["name"] for ln in lines if ln["same"]]
        if same:
            out["already_there"] = same[:4]
        choose = {k: [c["name"] for c in r["candidates"][:4]] for k, r in [("supplier", card["supplier"]), ("broker", card["broker"]), *((f"subcategory of item {i + 1}", ln["type"]) for i, ln in enumerate(lines))] if r["state"] == "choose"}
        if choose:
            out["choose_from"] = choose
        if "type" in fields and not any("subcategory" in k for k in choose):
            out["subcategories_there_are"] = [t["name"] for t in card["types"][:60]]
            out["note"] = "Name the two or three of these that fit the item best and ask which one: the person may not be looking at the screen."
        return out
    if card["money"] and any(ln["note"] for ln in lines):
        out["needs_tap"] = "The selling rate is below the purchase rate. Ask the person to check it and press Save on the screen."
        return out
    out["read_back"] = read_back(card)
    return out


def read_back(card: dict[str, Any]) -> dict[str, str]:
    lines = card["lines"]
    kinds = list(dict.fromkeys(ln["type"]["name"] for ln in lines))

    def one(ln: dict[str, Any], ml: bool) -> str:
        r = _rates(ln, ml)
        return f"{ln['name']}, {size_words(ln)}" + (f", {r}" if r else "")

    def up(t: str) -> str:  # only the first letter: names keep their capitals
        return t[:1].upper() + t[1:]

    links = [f"{k} {card[k]['name']}" for k in SHARED if card[k]["id"]]
    none = [] if links else ["no supplier"]
    if card["money"] and not any(ln.get("buy") or ln.get("sell") for ln in lines):
        none.append("no rates")
    many = len(lines) > 1
    head_en, head_ml = (f"{len(lines)} new items: ", f"{len(lines)} പുതിയ ഐറ്റം: ") if many else ("New item: ", "പുതിയ ഐറ്റം: ")
    more = f" and {len(lines) - 6} more on the screen" if len(lines) > 6 else ""
    en = head_en + "; ".join(one(x, False) for x in lines[:6]) + more + f". Under {' and '.join(kinds[:3])}. " + (up(", ".join(links)) + ". " if links else "") + (up(" and ".join(none)) + ". " if none else "") + ("Shall I save them all?" if many else "Shall I save it?")
    ml = head_ml + "; ".join(one(x, True) for x in lines[:6]) + (f", പിന്നെ {len(lines) - 6} എണ്ണം കൂടി" if more else "") + f". Subcategory {', '.join(kinds[:3])}. " + (", ".join(links) + ". " if links else "") + "Save ചെയ്യട്ടെ?"
    return {"en": en, "ml": ml}


# ------------------------------------------------------------------ save and take back

async def save(ctx: ToolContext, rows: list[dict[str, Any]]) -> list[dict[str, str]]:
    """All of them, or none."""
    from decimal import Decimal

    from app.routers.catalog import CatalogItemCreate, _insert_catalog_item, _invalidate_catalog_read_caches
    from app.services.create_lock import serialize_create

    bid = A._bid(ctx)
    out = []
    # One group at a time in a shop: two people adding the same item at once cannot both save it.
    async with serialize_create(ctx.db, f"items:{bid}"):
        try:
            for r in rows:
                dup = (await ctx.db.execute(select(CatalogItem.name).where(CatalogItem.business_id == bid, CatalogItem.deleted_at.is_(None), func.lower(CatalogItem.name) == r["name"].lower()).limit(1))).scalar_one_or_none()
                if dup:
                    raise ToolError("already_exists", f"{dup} was already added. Nothing was saved.")
                body = CatalogItemCreate(**{k: v for k, v in r.items() if k not in ("reorder_level", "ref") and v is not None})
                item, _, _ = await _insert_catalog_item(bid, ctx.db, body, created_by=uuid.UUID(ctx.user_id))
                if r.get("reorder_level") is not None:
                    item.reorder_level = Decimal(str(r["reorder_level"]))
                await ctx.db.flush()
                out.append({"id": str(item.id), "name": item.name, **({"ref": r["ref"]} if r.get("ref") else {})})
            await ctx.db.commit()
        except HTTPException as e:
            await ctx.db.rollback()
            d = e.detail
            raise ToolError("item_not_created", f"{d.get('message') if isinstance(d, dict) else d}. Nothing was saved.") from e
        except Exception:
            await ctx.db.rollback()
            raise
    _invalidate_catalog_read_caches(bid)
    return out


async def take_back(ctx: ToolContext, ids: list[str]) -> None:
    """Undo right after saving: only while nobody has used any of them."""
    from app.models.stock_movement import StockMovement
    from app.models.stock_physical_count import StockPhysicalCount
    from app.routers.catalog import _invalidate_catalog_read_caches

    want = [uuid.UUID(i) for i in ids]
    items = (await ctx.db.execute(select(CatalogItem).where(CatalogItem.business_id == A._bid(ctx), CatalogItem.id.in_(want), CatalogItem.created_by_user_id == uuid.UUID(ctx.user_id)))).scalars().all()
    used = any(float(i.current_stock or 0) or i.opening_stock_set_at for i in items)
    for col in (TradePurchaseLine.catalog_item_id, StockMovement.item_id, StockPhysicalCount.item_id):
        used = used or (await ctx.db.execute(select(col).where(col.in_(want)).limit(1))).first() is not None
    if used:
        raise ToolError("in_use", "One of them is already used, so they stay. Open the item to change it.")
    for i in items:
        await ctx.db.delete(i)
    await ctx.db.commit()
    _invalidate_catalog_read_caches(A._bid(ctx))


async def card_for_chat(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    """The typed chat's reading of "add an item", as the same form."""
    return (await build(ctx, merge({}, said_in(args))))[0]


def said_in(args: dict[str, Any]) -> dict[str, Any]:
    """The create_item arguments of an AI, in the words of this form."""
    lines = [x for x in args.get("lines") or [] if isinstance(x, dict)] or [{k: args.get(k) for k in ("name", "unit", "size", "buy", "sell", "basis")} | ({"size": args["kg_per_bag"]} if args.get("kg_per_bag") else {})]
    return {"lines": lines, "subcategory": args.get("subcategory") or args.get("category"), "supplier": args.get("supplier"), "broker": args.get("broker")}
