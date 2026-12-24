"""The assistant's purchase card (Phase C).

One AI reading gives rough names and numbers. Everything after that is normal code: match names, fill terms from
the supplier's last purchase, check every rule with the same functions the purchase form uses, and get the real total.
The card carries every problem at once so the screen can highlight them together. Nothing is saved here; ``save_card``
runs only when the user taps Save.
"""
from __future__ import annotations

import re
import uuid
from datetime import date, timedelta
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select

from app.models import CatalogItem, TradePurchase
from app.models.contacts import Broker, Supplier
from app.models.trade_purchase import TradePurchaseLine
from app.services import agent_actions as A
from app.services.name_match import find
from app.services.tool_registry import ToolContext, ToolError

SAVED_STATUSES = ("saved", "confirmed", "paid", "partially_paid", "overdue", "due_soon")
TERM_KEYS = ("broker_id", "payment_days", "commission_mode", "commission_percent", "commission_money", "freight_amount", "freight_type", "discount")
MAX_CANDIDATES = 5

# Words people say in Malayalam. Units first, then the common item names; anything else falls back to spelling similarity.
MALAYALAM_UNITS = {
    "ചാക്ക്": "bag", "ചാക്ക": "bag", "ചാക്കു": "bag", "ചാക്കുകൾ": "bag", "ബാഗ്": "bag",
    "കിലോ": "kg", "കിലോഗ്രാം": "kg", "കിലോയ്ക്ക്": "kg",
    "പെട്ടി": "box", "ബോക്സ്": "box", "ടിൻ": "tin", "എണ്ണം": "piece", "പീസ്": "piece",
}
MALAYALAM_ITEMS = {
    "അരി": "rice", "പഞ്ചസാര": "sugar", "ഗോതമ്പ്": "wheat", "മൈദ": "maida", "റവ": "rava", "ആട്ട": "atta",
    "ഉഴുന്ന്": "urad", "പരിപ്പ്": "dal", "കടല": "gram", "പയർ": "green gram", "ചെറുപയർ": "green gram", "വൻപയർ": "cowpea",
    "എണ്ണ": "oil", "വെളിച്ചെണ്ണ": "coconut oil", "ഉപ്പ്": "salt", "മുളക്": "chilli", "മുളകുപൊടി": "chilli powder",
    "മല്ലി": "coriander", "മഞ്ഞൾ": "turmeric", "തേയില": "tea", "ചായപ്പൊടി": "tea", "ശർക്കര": "jaggery",
    "അവൽ": "aval", "കടുക്": "mustard", "ജീരകം": "cumin", "പുട്ടുപൊടി": "puttu", "ബിസ്കറ്റ്": "biscuit",
}

_FIELD_OF_CODE = {
    "rate_missing": "rate",
    "rate_basis_missing": "rate_basis",
    "selling_rate_bad": "selling_rate",
    "selling_basis_missing": "selling_basis",
    "kg_per_bag_missing": "kg_per_bag",
    "bad_unit": "unit",
    "confirm_item": "item",
    "item_not_found": "item",
    "ambiguous_item": "item",
}


def _norm(text: Any) -> str:
    return re.sub(r"[^\w\s]", " ", re.sub(r"\s+", " ", str(text or "")).strip().lower()).strip()


def _sounds(text: Any) -> set[str]:
    """Words of a name, with spellings that sound the same made one: speech cannot tell SREE, SRI, SHREE and SHRI apart."""
    return {"sri" if w in ("sree", "shri", "shree") else w for w in _norm(text).split()}


def _english(text: str) -> str:
    """Swap known Malayalam words for English so they can match catalog names."""
    out = []
    for tok in re.split(r"\s+", str(text or "").strip()):
        out.append(MALAYALAM_ITEMS.get(tok) or MALAYALAM_UNITS.get(tok) or tok)
    return " ".join(out)


def match_name(query: str, rows: list[tuple[uuid.UUID, str]]) -> tuple[tuple[uuid.UUID, str] | None, list[dict[str, str]]]:
    """(exact row | None, close candidates). A non-exact name is never picked for the user."""
    f = find(query, rows)
    return f.exact, [] if f.exact else [{"id": str(rid), "name": name} for rid, name in (f.full or f.near)[:MAX_CANDIDATES]]


def _f(v: Any) -> float | None:
    if v is None or v == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _issue(line: int | None, field: str, message: str) -> dict[str, Any]:
    return {"line": line, "field": field, "message": message}


async def _supplier_rows(ctx: ToolContext) -> list[tuple[uuid.UUID, str]]:
    return [(r[0], r[1]) for r in (await ctx.db.execute(select(Supplier.id, Supplier.name).where(Supplier.business_id == A._bid(ctx)))).all()]


async def _item_rows(ctx: ToolContext) -> list[tuple[uuid.UUID, str]]:
    q = select(CatalogItem.id, CatalogItem.name).where(CatalogItem.business_id == A._bid(ctx), CatalogItem.deleted_at.is_(None))
    return [(r[0], r[1]) for r in (await ctx.db.execute(q)).all()]


def _uuid(v: Any) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(v))
    except (TypeError, ValueError):
        return None


async def _resolve(ctx: ToolContext, rows: list[tuple[uuid.UUID, str]], ident: Any, name: Any, pick_only_match: bool = False, what: str | None = None) -> dict[str, Any]:
    """{id, name, state: ok|choose|missing, candidates}. An id from the screen wins over the spoken name.
    ``pick_only_match`` (voice, where every detail is read back before saving): one name that has every word said is taken.
    ``what`` (item, supplier, broker): also use the words people taught the app for it."""
    by_id = {r[0]: r[1] for r in rows}
    rid = _uuid(ident)
    if rid is not None and rid in by_id:
        return {"id": str(rid), "name": by_id[rid], "state": "ok", "candidates": []}
    said = str(name or "").strip()
    if not said:
        return {"id": None, "name": "", "state": "missing", "candidates": []}
    f = find(said, rows, MAX_CANDIDATES)
    hit = f.exact
    if hit is None and what:
        from app.services import learned_words

        taught = [i for i in await learned_words.meant(ctx.db, A._bid(ctx), what, said) if i in by_id]
        hit = (taught[0], by_id[taught[0]]) if len(taught) == 1 else None
    if hit is None and pick_only_match and len(f.full) == 1:
        hit = f.full[0]
    if hit is not None:
        return {"id": str(hit[0]), "name": hit[1], "state": "ok", "candidates": []}
    cands = [{"id": str(i), "name": n} for i, n in (f.full or f.near)[:MAX_CANDIDATES]]
    out: dict[str, Any] = {"id": None, "name": said, "state": "choose" if cands else "missing", "candidates": cands}
    if len(f.full) > MAX_CANDIDATES:
        out["how_many"] = len(f.full)
    if not f.full:
        out["teach"] = True  # a word the app does not know: what they pick now is remembered
    return out


async def last_terms(ctx: ToolContext, supplier_id: uuid.UUID) -> dict[str, Any]:
    """Broker and payment terms copied from this supplier's most recent saved purchase."""
    p = (
        await ctx.db.execute(
            select(TradePurchase)
            .where(TradePurchase.business_id == A._bid(ctx), TradePurchase.supplier_id == supplier_id, TradePurchase.status.in_(SAVED_STATUSES))
            .order_by(TradePurchase.purchase_date.desc(), TradePurchase.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    return _terms_of(p) if p is not None else {k: None for k in TERM_KEYS}


def _has_commission(t: dict[str, Any]) -> bool:
    return bool(t.get("commission_percent") or t.get("commission_money"))


async def _usual_terms(ctx: ToolContext, supplier_id: str, broker_id: str | None) -> dict[str, Any]:
    """What this supplier's last bill had, or what is written on the supplier and the broker. Offered in a talk, never filled in quietly."""
    out = {k: v for k, v in (await last_terms(ctx, uuid.UUID(supplier_id))).items() if v}
    s = await ctx.db.get(Supplier, uuid.UUID(supplier_id))
    if s is not None:
        for k, v in (("broker_id", str(s.broker_id) if s.broker_id else None), ("payment_days", s.default_payment_days), ("discount", _f(s.default_discount))):
            if v and not out.get(k):
                out[k] = v
    if broker_id and out.get("broker_id") != broker_id:  # another broker this time: not the old one's commission
        for k in ("broker_id", "commission_mode", "commission_percent", "commission_money"):
            out.pop(k, None)
    if not _has_commission(out) and (bid := _uuid(broker_id or out.get("broker_id"))) and (b := await ctx.db.get(Broker, bid)) is not None and b.commission_value:
        flat = b.commission_type == "flat"
        out |= {"commission_mode": "flat_invoice" if flat else "percent", "commission_money" if flat else "commission_percent": _f(b.commission_value)}
    if not _has_commission(out):
        out.pop("commission_mode", None)
    if not out.get("freight_amount"):
        out.pop("freight_type", None)
    return out


def _add_usual(terms: dict[str, Any], usual: dict[str, Any]) -> dict[str, Any]:
    """The usual terms this bill does not have yet."""
    return {k: v for k, v in usual.items() if not terms.get(k) and not (k.startswith("commission") and _has_commission(terms)) and not (k.startswith("freight") and terms.get("freight_amount"))}


_COMMISSION_UNIT = {"flat_kg": ("kg", "bag"), "flat_bag": ("bag",), "flat_box": ("box",), "flat_tin": ("tin",)}


def _term_issues(terms: dict[str, Any], draft: dict[str, Any], units: list[str | None]) -> list[dict[str, Any]]:
    out = []
    days, disc, pct = _f(terms.get("payment_days")), _f(terms.get("discount")), _f(terms.get("commission_percent"))
    if days is not None and not 0 <= days <= 365:
        out.append(_issue(None, "payment_days", "Payment days must be between 0 and 365."))
    if disc is not None and not 0 <= disc < 100:
        out.append(_issue(None, "discount", "The discount is in percent. How many percent?"))
    if pct is not None and not 0 <= pct <= 100:
        out.append(_issue(None, "commission", "A commission in percent cannot be more than 100."))
    if draft.get("commission_said") not in (None, ""):
        out.append(_issue(None, "commission", f"Commission {A._inr(_f(draft['commission_said']) or 0).lstrip('₹')}: percent, or rupees for each bag, each kg or the whole bill?"))
    need = _COMMISSION_UNIT.get(str(terms.get("commission_mode") or ""))
    if need and terms.get("commission_money") and units and all(units) and not set(units) & set(need):
        out.append(_issue(None, "commission", f"Nothing on this bill is in {({'kg': 'kg', 'box': 'boxes'}.get(need[0]) or need[0] + 's')}. Is the commission in percent, or rupees for the whole bill?"))
    return out


def _terms_of(p: TradePurchase) -> dict[str, Any]:
    return {
        "broker_id": str(p.broker_id) if p.broker_id else None,
        "payment_days": p.payment_days,
        "commission_mode": p.commission_mode,
        "commission_percent": _f(p.commission_percent),
        "commission_money": _f(p.commission_money),
        "freight_amount": _f(p.freight_amount),
        "freight_type": p.freight_type,
        "discount": _f(p.discount),
    }


async def _broker_name(ctx: ToolContext, broker_id: Any) -> str | None:
    bid = _uuid(broker_id)
    if bid is None:
        return None
    return (await ctx.db.execute(select(Broker.name).where(Broker.id == bid, Broker.business_id == A._bid(ctx)))).scalar_one_or_none()


def _draft_basis(v: Any) -> str | None:
    b = A._basis_of(v)
    return None if b is None else ("per_kg" if b == "per_kg" else "per_unit")


async def _last_prices(ctx: ToolContext, item_id: str, supplier_id: str | None, unit: str | None, basis: str | None) -> tuple[dict[str, Any] | None, dict[str, Any], str]:
    """(last bill, prices said the way this line is, the unit). ``rate_from`` / ``sell_from`` say where each comes from: "bill" is a real
    purchase, "saved" is only the price written on the item. They are never shown under one name."""
    from app.services.item_checks import unit_in_doubt
    from app.services.trade_purchase_service import last_purchase_defaults

    item = (await ctx.db.execute(select(CatalogItem).where(CatalogItem.id == uuid.UUID(item_id), CatalogItem.business_id == A._bid(ctx)))).scalar_one()
    kg, base = float(item.default_kg_per_bag or 0), A._unit_of(item.default_purchase_unit or item.default_unit)
    unit = unit or base
    try:
        last = await last_purchase_defaults(ctx.db, A._bid(ctx), catalog_item_id=item.id, supplier_id=uuid.UUID(supplier_id) if supplier_id else None)
    except Exception:  # noqa: BLE001 - the last rate is only a hint
        last = {"source": "none"}
    known = last.get("source") not in (None, "none")
    was, was_kg = A._unit_of(last.get("unit")), _f(last.get("kg_per_unit")) or kg
    doubt = unit_in_doubt(item)
    bill = {k: A.convert_price(_f(last.get(f)), was, was_kg, unit, kg) if known else None for k, f in (("rate", "purchase_rate"), ("sell", "selling_rate"))}
    saved = {"rate": A._fallback_rate(item, unit, kg), "sell": None if doubt else A.convert_price(_f(item.default_selling_cost), base, kg, unit, kg)}
    per_kg = unit == "bag" and basis == "per_kg" and kg > 0
    hint: dict[str, Any] = {"basis": ("per_kg" if per_kg else "per_bag") if unit == "bag" else "per_unit"}
    for k in ("rate", "sell"):
        v = bill[k] or saved[k]
        hint[k] = (round(v / kg, 4) if per_kg else round(v, 2)) if v else None
        hint[f"{k}_from"] = ("bill" if bill[k] else "saved") if v else None
    hint["date"], hint["supplier"] = (last.get("purchase_date"), last.get("supplier_name")) if known else (None, None)
    hint["saved_doubt"] = _f(item.default_landing_cost) if doubt and not bill["rate"] else None
    return ({"rate": _f(last.get("purchase_rate")), "unit": last.get("unit"), "per_kg": _f(last.get("landing_cost_per_kg")), "date": last.get("purchase_date")} if known else None), hint, unit


def _heard(r: dict[str, Any], before: Any) -> str | None:
    """The word that was not understood, kept until something is picked for it."""
    return (str(before)[:80] if before else None) or (r["name"][:80] if r.get("teach") else None)


def _to_learn(what: str, r: dict[str, Any], heard: str | None) -> list[dict[str, str]]:
    return [{"what": what, "word": heard, "id": r["id"]}] if heard and r["id"] else []


async def _likely_basis(ctx: ToolContext, item_id: str, rate: float, hint: dict[str, Any]) -> str | None:
    """Per bag or per kg, when only one of them is near the last or saved price. Otherwise None, and it is asked."""
    size, known = await _bag_kg(ctx, item_id), hint.get("rate")
    if not size or not known or hint["basis"] == "per_unit":
        return None
    a_bag = known * size if hint["basis"] == "per_kg" else known
    bag, kg = 0.5 <= rate / a_bag <= 2, 0.5 <= rate * size / a_bag <= 2
    return "per_bag" if bag and not kg else "per_kg" if kg and not bag else None


def _bagged(price: float | None, basis: Any) -> bool:
    return price is not None and "bag" in str(basis or "").lower()


def _per_kilo(price: float, size: float | None) -> float | None:
    return round(price / size, 4) if size else None


async def _bag_kg(ctx: ToolContext, item_id: str) -> float | None:
    from app.services.item_checks import bag_size

    item = await ctx.db.get(CatalogItem, uuid.UUID(item_id))
    return float(item.default_kg_per_bag or 0) or bag_size(item.name)


async def _unit_help(ctx: ToolContext, item_id: str, qty: float) -> dict[str, Any] | None:
    """Bags of an item that is kept in kg: the same amount in kg, and the bag size its name gives."""
    from app.services.item_checks import bag_size, unit_in_doubt
    from app.services.purchase_line_unit_validation import validate_purchase_line_unit

    item = await ctx.db.get(CatalogItem, uuid.UUID(item_id))
    kg = bag_size(item.name)
    if not kg or not validate_purchase_line_unit(item, "bag"):
        return None
    return {"kg_per_bag": kg, "kg": round(qty * kg, 3), "can_fix": (ctx.role or "") in ("owner", "admin") and unit_in_doubt(item)}


async def build_card(ctx: ToolContext, draft: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """(card, args). ``args`` is what ``run_create_purchase`` needs, or None while the card still has problems."""
    from app.services.business_time import business_today
    from app.services.trade_preview_service import build_trade_purchase_preview, build_trade_purchase_validate

    draft = draft if isinstance(draft, dict) else {}
    issues: list[dict[str, Any]] = []

    pick = bool(draft.get("pick_only_match"))
    ask_rates = bool(draft.get("ask_rates"))  # a talk: a price nobody said is asked for, not filled in quietly
    sup = await _resolve(ctx, await _supplier_rows(ctx), draft.get("supplier_id"), draft.get("supplier"), pick, "supplier")
    if sup["state"] == "missing":
        issues.append(_issue(None, "supplier", "Which supplier?" if not sup["name"] else f"No supplier matches '{sup['name']}'."))
    elif sup["state"] == "choose":
        issues.append(_issue(None, "supplier", f"Pick the supplier for '{sup['name']}'."))

    today = business_today()
    try:
        d = date.fromisoformat(str(draft.get("purchase_date") or "")) if draft.get("purchase_date") else today
    except ValueError:
        d = today
        issues.append(_issue(None, "date", "The date was not understood. Pick the date."))
    if not draft.get("confirm_date") and (d > today + timedelta(days=A.ODD_DATE_AHEAD_DAYS) or d < today - timedelta(days=A.ODD_DATE_BEHIND_DAYS)):
        issues.append(_issue(None, "date", f"{d.isoformat()} is far from today ({today.isoformat()}). Check the date."))

    was_heard = draft.get("heard") if isinstance(draft.get("heard"), dict) else {}
    heard = {"supplier": _heard(sup, was_heard.get("supplier")), "broker": None}
    learn = _to_learn("supplier", sup, heard["supplier"])
    terms = {k: None for k in TERM_KEYS}
    if sup["id"] and not ask_rates:
        terms.update(await last_terms(ctx, uuid.UUID(sup["id"])))
    if isinstance(draft.get("terms"), dict):
        terms.update({k: v for k, v in draft["terms"].items() if k in TERM_KEYS})
    broker = None
    if str(draft.get("broker") or "").strip():
        rows_b = [(b[0], b[1]) for b in (await ctx.db.execute(select(Broker.id, Broker.name).where(Broker.business_id == A._bid(ctx)))).all()]
        broker = await _resolve(ctx, rows_b, None, draft["broker"], pick, "broker")
        heard["broker"] = _heard(broker, was_heard.get("broker"))
        learn += _to_learn("broker", broker, heard["broker"])
        if broker["state"] == "ok":
            terms["broker_id"], broker = broker["id"], None
        else:
            terms["broker_id"] = None
            issues.append(_issue(None, "broker", f"Pick the broker for '{broker['name']}'." if broker["state"] == "choose" else f"No broker matches '{broker['name']}'."))
    elif was_heard.get("broker") and terms["broker_id"]:  # picked on the screen
        heard["broker"] = str(was_heard["broker"])[:80]
        learn += _to_learn("broker", {"id": terms["broker_id"]}, heard["broker"])
    offer: dict[str, Any] = {}
    if sup["id"] and (ask_rates or draft.get("same_terms")):
        offer = _add_usual(terms, await _usual_terms(ctx, sup["id"], terms["broker_id"]))
        if broker is not None:
            offer.pop("broker_id", None)
        if draft.get("same_terms"):
            terms.update(offer)
            offer = {}
    terms["broker_name"] = await _broker_name(ctx, terms["broker_id"])
    if offer.get("broker_id"):
        offer["broker_name"] = await _broker_name(ctx, offer["broker_id"])

    gst_inclusive = bool(draft.get("gst_inclusive"))
    item_rows = await _item_rows(ctx)
    raw_lines = draft.get("lines") if isinstance(draft.get("lines"), list) else []
    cards: list[dict[str, Any]] = []
    rows: list[dict[str, Any]] = []
    seen: set = set()
    for i, ln in enumerate(raw_lines[: A.MAX_LINES]):
        ln = ln if isinstance(ln, dict) else {}
        item = await _resolve(ctx, item_rows, ln.get("catalog_item_id"), ln.get("item"), pick, "item")
        unit = A._unit_of(MALAYALAM_UNITS.get(str(ln.get("unit") or "").strip(), ln.get("unit")))
        try:
            qty = A._num(ln.get("qty"), "qty") if ln.get("qty") not in (None, "") else None
        except ToolError:
            qty = None
        basis = _draft_basis(ln.get("rate_basis"))
        try:
            rate = A._num(ln.get("rate"), "rate") if ln.get("rate") not in (None, "") else None
        except ToolError:
            rate = None
        try:
            sell = A._num(ln.get("selling_rate"), "selling_rate") if ln.get("selling_rate") not in (None, "") else None
        except ToolError:
            sell = None
        sell = sell or None  # 0 is "not given"
        sell_basis = ln.get("selling_rate_basis")
        same_rate, same_sell = bool(ln.get("same_rate")), bool(ln.get("same_selling_rate"))
        c: dict[str, Any] = {
            "item": item, "qty": qty, "unit": unit or None, "rate": rate, "rate_basis_key": basis,
            "rate_basis": None, "kg_per_bag": None, "tax_percent": None, "hsn_code": None, "rate_source": None, "last_rate": None,
            "selling_rate": sell, "selling_basis_key": _draft_basis(sell_basis), "selling_note": None, "hint": None,
            "heard": _heard(item, ln.get("heard")),
            "same_rate": same_rate, "same_selling_rate": same_sell, "no_selling_rate": bool(ln.get("no_selling_rate")) and sell is None and not same_sell,
        }
        learn += _to_learn("item", item, c["heard"])
        line_issues: list[dict[str, Any]] = []
        if item["state"] == "missing":
            line_issues.append(_issue(i, "item", "Which item?" if not item["name"] else f"No item matches '{item['name']}'."))
        elif item["state"] == "choose":
            line_issues.append(_issue(i, "item", f"Pick the item for '{item['name']}'."))
        if qty is None or qty <= 0:
            line_issues.append(_issue(i, "qty", "How many?"))
        rate_basis = ln.get("rate_basis")
        if item["state"] == "ok" and unit == "kg" and (_bagged(rate, rate_basis) or _bagged(sell, sell_basis)):
            # "1,900 a bag" on a line written in kg is 38 a kg for a 50 kg bag, never 1,900 a kg.
            size = await _bag_kg(ctx, item["id"])
            rate, basis = (_per_kilo(rate, size), None) if _bagged(rate, rate_basis) else (rate, basis)
            sell = _per_kilo(sell, size) if _bagged(sell, sell_basis) else sell
            rate_basis = sell_basis = None
            c.update(rate=rate, rate_basis_key=basis, selling_rate=sell, selling_basis_key=None)
            if not size:
                line_issues.append(_issue(i, "rate", f"What is the rate of {item['name']} for one kg?"))
        if item["state"] == "ok":
            last, hint, as_unit = await _last_prices(ctx, item["id"], sup["id"], unit or None, basis)
            c["last_rate"], c["hint"] = last if sup["id"] else None, hint
            if rate and not rate_basis and unit == "bag":
                rate_basis = c["rate_basis_key"] = await _likely_basis(ctx, item["id"], rate, hint)
            if same_rate:
                rate, rate_basis = (hint["rate"] if hint["rate_from"] == "bill" else None), hint["basis"]
            if same_sell:
                sell, sell_basis = (hint["sell"] if hint["sell_from"] == "bill" else None), hint["basis"]
            c["rate"], c["selling_rate"] = rate, sell
            # Said before any price is asked for: a price "per bag" means nothing while the item is kept in kg.
            c["unit_help"] = await _unit_help(ctx, item["id"], qty) if unit == "bag" and qty and qty > 0 else None
            if c["unit_help"]:
                line_issues.append(_issue(i, "qty", f"The app keeps {item['name']} in kg, not in bags."))
            elif rate is None and (ask_rates or same_rate) and not any(x["field"] == "rate" for x in line_issues):
                line_issues.append(_issue(i, "rate", f"{item['name']} was never bought here, so there is no last rate. What is the purchase rate?" if same_rate else f"What is the purchase rate per {as_unit}?"))
        if item["state"] == "ok" and not line_issues:
            payload: dict[str, Any] = {"item": item["id"], "qty": qty, "unit": unit or None, "rate_basis": rate_basis, "selling_rate": sell, "selling_rate_basis": sell_basis}
            if rate is not None:
                payload["rate"] = rate
            try:
                row = await A._purchase_line(ctx, i + 1, payload, seen, gst_inclusive)
            except ToolError as e:
                msg = str(e)
                field = _FIELD_OF_CODE.get(e.code) or ("item" if "twice" in msg else "qty")
                line_issues.append(_issue(i, field, msg))
            else:
                rows.append(row)
                c["wire"] = {k: v for k, v in row.items() if k not in A._DISPLAY_ONLY}  # what the New purchase page puts on its own line
                c["unit"] = row["unit"]
                bag = row["unit"] == "bag"
                per_kg = bag and row.get("rate_basis") == "per kg"
                c["rate"] = row["landing_cost_per_kg"] if per_kg else row["landing_cost"]
                c["rate_basis"] = row["rate_basis"]
                c["rate_basis_key"] = ("per_kg" if per_kg else "per_bag") if bag else "per_unit"
                c["rate_source"] = row.get("rate_source")
                c["kg_per_bag"] = row.get("kg_per_unit")
                c["tax_percent"] = row.get("tax_percent")
                c["hsn_code"] = row.get("hsn_code")
                if row.get("selling_rate"):
                    c["selling_rate"] = row["selling_shown"]
                    c["selling_basis_key"] = {"per kg": "per_kg", "per bag": "per_bag"}[row["selling_basis"]] if bag else "per_unit"
                    c["selling_note"] = _selling_note(row, hint, float(row.get("kg_per_unit") or 0))
        if ln.get("ref"):  # read from a photo: which line of it, and what could not be read there
            c["ref"], c["check"] = str(ln["ref"])[:80], [str(f)[:12] for f in (ln.get("check") or [])[:6]]
        c["issues"] = line_issues
        issues.extend(line_issues)
        cards.append(c)
    if not raw_lines:
        issues.append(_issue(None, "lines", "Which items and how many?"))
    issues.extend(_term_issues(terms, draft, [c["unit"] for c in cards]))

    args: dict[str, Any] | None = None
    total: float | None = None
    similar: dict[str, Any] | None = None
    discount_money: float | None = None
    rupees_off = _f(draft.get("discount_rupees"))
    if not issues and sup["id"]:
        args = {
            "supplier_id": sup["id"], "supplier_name": sup["name"], "purchase_date": d.isoformat(), "lines": rows,
            "request_id": str(draft.get("request_id") or uuid.uuid4().hex),
            "terms": {k: terms[k] for k in TERM_KEYS},
            "learn": learn,
        }
        if draft.get("invoice_number"):
            args["invoice_number"] = str(draft["invoice_number"])[:64]
        try:
            if rupees_off or terms["discount"]:
                goods = float(build_trade_purchase_preview(A._purchase_body({**args, "terms": {}})).total_amount)
                if rupees_off and goods > 0:  # a bill keeps its discount in percent
                    terms["discount"] = args["terms"]["discount"] = round(rupees_off / goods * 100, 2)
                    rupees_off = None
                discount_money = round(goods * float(terms["discount"] or 0) / 100, 2)
                if not 0 <= float(terms["discount"] or 0) < 100:
                    raise ValueError("The discount is more than the bill.")
            body = A._purchase_body(args)
            check = build_trade_purchase_validate(body)
            if not check.ok:
                e0 = (check.errors or [{}])[0]
                issues.append(_issue(None, "lines", str(e0.get("msg") or e0.get("message") or e0)[:300]))
                args = None
            else:
                total = float(build_trade_purchase_preview(body).total_amount)
                similar = await _similar_bill(ctx, body, total)
        except Exception as e:  # noqa: BLE001 - a schema problem shows on the card, not after Save
            first = e.errors()[0] if hasattr(e, "errors") else None
            issues.append(_issue(None, "lines", (f"{'.'.join(str(x) for x in first['loc'])}: {first['msg']}" if first else str(e))[:300]))
            args = None
    card = {
        "supplier": sup,
        "lines": cards,
        "purchase_date": d.isoformat(),
        "invoice_number": str(draft.get("invoice_number") or "") or None,
        "gst_inclusive": gst_inclusive,
        "confirm_date": bool(draft.get("confirm_date")),
        "terms": terms,
        "heard": heard,
        "broker": broker,  # a spoken broker name that still has to be picked
        "request_id": str(draft.get("request_id") or uuid.uuid4().hex),
        "total": total,
        "offer": offer or None,
        "extras_asked": bool(draft.get("extras_asked")),
        "commission_said": _f(draft.get("commission_said")),
        "discount_rupees": rupees_off,
        "discount_money": discount_money,
        "similar": similar,
        "issues": issues,
        "ready": not issues and total is not None,
        "ask_rates": ask_rates,
    }
    if isinstance(draft.get("photo"), dict):
        card["photo"] = {"total": _f(draft["photo"].get("total")), "no_date": bool(draft["photo"].get("no_date"))}
    if args is not None:
        args["request_id"] = card["request_id"]
    return card, args


async def _similar_bill(ctx: ToolContext, body: Any, total: float) -> dict[str, Any] | None:
    """A bill saved lately with the same supplier, items and amount: said before Save, by the same rule that stops it at Save."""
    from decimal import Decimal

    from app.services.trade_purchase_service import find_matching_duplicate_trade_purchase

    p = await find_matching_duplicate_trade_purchase(ctx.db, A._bid(ctx), supplier_id=body.supplier_id, purchase_date=body.purchase_date, lines=body.lines, target_total=Decimal(str(total)))
    return None if p is None else {"id": str(p.id), "bill": p.human_id, "date": p.purchase_date.isoformat(), "total": float(p.total_amount or 0)}


def _selling_note(row: dict[str, Any], hint: dict[str, Any], kg: float) -> str | None:
    """What looks wrong about a selling rate, in plain words. It can still be saved with a tap."""
    sell, cost = float(row["selling_rate"]), float(row["landing_cost"])
    last = float(hint["sell"] or 0) * (kg if hint["basis"] == "per_kg" else 1)
    if sell < cost - 0.005:
        return "Lower than the purchase rate"
    if sell > cost * A.ODD_TIMES:
        return "Far above the purchase rate"
    if last and not last / A.ODD_TIMES <= sell <= last * A.ODD_TIMES:
        return "Very different from last time" if hint["sell_from"] == "bill" else "Very different from the saved price"
    return None


async def card_for_chat(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    """The assistant's create_purchase arguments, shown as a card (no second AI call)."""
    return (await build_card(ctx, args))[0]


async def save_card(ctx: ToolContext, draft: dict[str, Any], allow_duplicate: bool = False) -> dict[str, Any]:
    from app.services import learned_words

    card, args = await build_card(ctx, draft)
    if not card["ready"] or args is None:
        raise HTTPException(422, {"code": "card_incomplete", "message": "The card still has things to fix.", "card": card})
    args["allow_duplicate"] = bool(allow_duplicate)
    learn = args.pop("learn", None)
    try:
        out = await A.run_create_purchase(ctx, args)
    except ToolError as e:
        if e.code == "duplicate_purchase":
            raise HTTPException(409, {"code": e.code, "message": str(e), "can_save_anyway": True}) from e
        raise HTTPException(422, {"code": e.code, "message": str(e)}) from e
    if ctx.audit is not None:
        await ctx.audit("create_purchase", args)
    await learned_words.from_purchase(ctx.db, A._bid(ctx), learn)
    return out


async def repeat_card(ctx: ToolContext, supplier: str | None, supplier_id: str | None) -> dict[str, Any]:
    """The supplier's last purchase as a fresh card for today. No AI."""
    sup = await _resolve(ctx, await _supplier_rows(ctx), supplier_id, supplier)
    if sup["state"] != "ok":
        return (await build_card(ctx, {"supplier": sup["name"], "lines": []}))[0]
    p = (
        await ctx.db.execute(
            select(TradePurchase)
            .where(TradePurchase.business_id == A._bid(ctx), TradePurchase.supplier_id == uuid.UUID(sup["id"]), TradePurchase.status.in_(SAVED_STATUSES))
            .order_by(TradePurchase.purchase_date.desc(), TradePurchase.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if p is None:
        card = (await build_card(ctx, {"supplier_id": sup["id"], "lines": []}))[0]
        card["issues"] = [_issue(None, "supplier", f"There is no earlier purchase from {sup['name']} to repeat.")]
        return card
    lines = (await ctx.db.execute(select(TradePurchaseLine).where(TradePurchaseLine.trade_purchase_id == p.id).order_by(TradePurchaseLine.item_name, TradePurchaseLine.id))).scalars().all()
    draft_lines = []
    for ln in lines:
        unit = A._unit_of(ln.unit)
        draft_lines.append(
            {
                "catalog_item_id": str(ln.catalog_item_id), "item": ln.item_name, "qty": float(ln.qty), "unit": unit,
                "rate": float(ln.landing_cost), "rate_basis": "per bag" if unit == "bag" else None,
                "selling_rate": _f(ln.selling_rate) or _f(ln.selling_cost), "selling_rate_basis": "per bag" if unit == "bag" else None,
            }
        )
    return (await build_card(ctx, {"supplier_id": sup["id"], "lines": draft_lines, "terms": _terms_of(p)}))[0]
