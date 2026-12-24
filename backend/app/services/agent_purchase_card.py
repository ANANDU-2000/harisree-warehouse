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
from rapidfuzz import fuzz, process
from sqlalchemy import func, select

from app.models import CatalogItem, TradePurchase
from app.models.contacts import Broker, Supplier
from app.models.trade_purchase import TradePurchaseLine
from app.services import agent_actions as A
from app.services.tool_registry import ToolContext, ToolError

SAVED_STATUSES = ("saved", "confirmed", "paid", "partially_paid", "overdue", "due_soon")
TERM_KEYS = ("broker_id", "payment_days", "commission_mode", "commission_percent", "commission_money", "freight_amount", "freight_type", "discount")
MAX_CANDIDATES = 5
MIN_SCORE = 60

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
    q = _norm(_english(query))
    if not q or not rows:
        return None, []
    exact = [r for r in rows if _norm(r[1]) == q]
    if len(exact) == 1:
        return exact[0], []
    tokens = q.split()
    scored: dict[uuid.UUID, tuple[float, str]] = {}
    for _name, score, idx in process.extract(q, [_norm(r[1]) for r in rows], scorer=fuzz.WRatio, limit=MAX_CANDIDATES * 3, score_cutoff=MIN_SCORE):
        scored[rows[idx][0]] = (score, rows[idx][1])
    for rid, name in rows:
        n = _norm(name)
        if tokens and all(t in n for t in tokens):
            scored[rid] = (max(scored.get(rid, (0, ""))[0], 85.0), name)
    best = sorted(scored.items(), key=lambda kv: (-kv[1][0], len(kv[1][1]), kv[1][1]))[:MAX_CANDIDATES]
    return None, [{"id": str(rid), "name": name} for rid, (_s, name) in best]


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


async def _resolve(ctx: ToolContext, rows: list[tuple[uuid.UUID, str]], ident: Any, name: Any, pick_only_match: bool = False) -> dict[str, Any]:
    """{id, name, state: ok|choose|missing, candidates}. An id from the screen wins over the spoken name.
    ``pick_only_match`` (voice, where every detail is read back before saving): one name that has every word said is taken."""
    by_id = {r[0]: r[1] for r in rows}
    rid = _uuid(ident)
    if rid is not None and rid in by_id:
        return {"id": str(rid), "name": by_id[rid], "state": "ok", "candidates": []}
    said = str(name or "").strip()
    if not said:
        return {"id": None, "name": "", "state": "missing", "candidates": []}
    row, cands = match_name(said, rows)
    if row is not None:
        return {"id": str(row[0]), "name": row[1], "state": "ok", "candidates": []}
    if pick_only_match:
        words = _sounds(_english(said))
        same = [r for r in rows if words and words == _sounds(r[1])]
        whole = same if len(same) == 1 else [r for r in rows if words and words <= _sounds(r[1])]
        if len(whole) == 1:
            return {"id": str(whole[0][0]), "name": whole[0][1], "state": "ok", "candidates": []}
    return {"id": None, "name": said, "state": "choose" if cands else "missing", "candidates": cands}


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
    """(last bill, {rate, sell, basis} said the way this line is, the unit). From the last bill, else the prices saved on the item."""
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
    rate = (A.convert_price(_f(last.get("purchase_rate")), was, was_kg, unit, kg) if known else None) or A._fallback_rate(item, unit, kg)
    sell = (A.convert_price(_f(last.get("selling_rate")), was, was_kg, unit, kg) if known else None) or A.convert_price(_f(item.default_selling_cost), base, kg, unit, kg)
    per_kg = unit == "bag" and basis == "per_kg" and kg > 0
    say = {k: round(v / kg, 4) if per_kg else round(v, 2) for k, v in (("rate", rate), ("sell", sell)) if v}
    hint = {"rate": say.get("rate"), "sell": say.get("sell"), "basis": ("per_kg" if per_kg else "per_bag") if unit == "bag" else "per_unit"}
    return ({"rate": _f(last.get("purchase_rate")), "unit": last.get("unit"), "per_kg": _f(last.get("landing_cost_per_kg")), "date": last.get("purchase_date")} if known else None), hint, unit


async def build_card(ctx: ToolContext, draft: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """(card, args). ``args`` is what ``run_create_purchase`` needs, or None while the card still has problems."""
    from app.services.business_time import business_today
    from app.services.trade_preview_service import build_trade_purchase_preview, build_trade_purchase_validate

    draft = draft if isinstance(draft, dict) else {}
    issues: list[dict[str, Any]] = []

    pick = bool(draft.get("pick_only_match"))
    ask_rates = bool(draft.get("ask_rates"))  # a talk: a price nobody said is asked for, not filled in quietly
    sup = await _resolve(ctx, await _supplier_rows(ctx), draft.get("supplier_id"), draft.get("supplier"), pick)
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

    terms = {k: None for k in TERM_KEYS}
    if sup["id"]:
        terms.update(await last_terms(ctx, uuid.UUID(sup["id"])))
    if isinstance(draft.get("terms"), dict):
        terms.update({k: v for k, v in draft["terms"].items() if k in TERM_KEYS})
    broker = None
    if str(draft.get("broker") or "").strip():
        rows_b = [(b[0], b[1]) for b in (await ctx.db.execute(select(Broker.id, Broker.name).where(Broker.business_id == A._bid(ctx)))).all()]
        broker = await _resolve(ctx, rows_b, None, draft["broker"], pick)
        if broker["state"] == "ok":
            terms["broker_id"], broker = broker["id"], None
        else:
            issues.append(_issue(None, "broker", f"Pick the broker for '{broker['name']}'." if broker["state"] == "choose" else f"No broker matches '{broker['name']}'."))
    terms["broker_name"] = await _broker_name(ctx, terms["broker_id"])

    gst_inclusive = bool(draft.get("gst_inclusive"))
    item_rows = await _item_rows(ctx)
    raw_lines = draft.get("lines") if isinstance(draft.get("lines"), list) else []
    cards: list[dict[str, Any]] = []
    rows: list[dict[str, Any]] = []
    seen: set = set()
    for i, ln in enumerate(raw_lines[: A.MAX_LINES]):
        ln = ln if isinstance(ln, dict) else {}
        item = await _resolve(ctx, item_rows, ln.get("catalog_item_id"), ln.get("item"), pick)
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
            "same_rate": same_rate, "same_selling_rate": same_sell, "no_selling_rate": bool(ln.get("no_selling_rate")) and sell is None and not same_sell,
        }
        line_issues: list[dict[str, Any]] = []
        if item["state"] == "missing":
            line_issues.append(_issue(i, "item", "Which item?" if not item["name"] else f"No item matches '{item['name']}'."))
        elif item["state"] == "choose":
            line_issues.append(_issue(i, "item", f"Pick the item for '{item['name']}'."))
        if qty is None or qty <= 0:
            line_issues.append(_issue(i, "qty", "How many?"))
        rate_basis = ln.get("rate_basis")
        if item["state"] == "ok":
            last, hint, as_unit = await _last_prices(ctx, item["id"], sup["id"], unit or None, basis)
            c["last_rate"], c["hint"] = last if sup["id"] else None, hint
            if same_rate:
                rate, rate_basis = hint["rate"], hint["basis"]
            if same_sell:
                sell, sell_basis = hint["sell"], hint["basis"]
            c["rate"], c["selling_rate"] = rate, sell
            if rate is None and (ask_rates or same_rate):
                line_issues.append(_issue(i, "rate", f"There is no last rate for {item['name']}. What is the purchase rate?" if same_rate else f"What is the purchase rate per {as_unit}?"))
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

    args: dict[str, Any] | None = None
    total: float | None = None
    if not issues and sup["id"]:
        args = {
            "supplier_id": sup["id"], "supplier_name": sup["name"], "purchase_date": d.isoformat(), "lines": rows,
            "request_id": str(draft.get("request_id") or uuid.uuid4().hex),
            "terms": {k: terms[k] for k in TERM_KEYS},
        }
        if draft.get("invoice_number"):
            args["invoice_number"] = str(draft["invoice_number"])[:64]
        try:
            body = A._purchase_body(args)
            check = build_trade_purchase_validate(body)
            if not check.ok:
                e0 = (check.errors or [{}])[0]
                issues.append(_issue(None, "lines", str(e0.get("msg") or e0.get("message") or e0)[:300]))
                args = None
            else:
                total = float(build_trade_purchase_preview(body).total_amount)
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
        "broker": broker,  # a spoken broker name that still has to be picked
        "request_id": str(draft.get("request_id") or uuid.uuid4().hex),
        "total": total,
        "issues": issues,
        "ready": not issues and total is not None,
        "ask_rates": ask_rates,
    }
    if isinstance(draft.get("photo"), dict):
        card["photo"] = {"total": _f(draft["photo"].get("total")), "no_date": bool(draft["photo"].get("no_date"))}
    if args is not None:
        args["request_id"] = card["request_id"]
    return card, args


def _selling_note(row: dict[str, Any], hint: dict[str, Any], kg: float) -> str | None:
    """What looks wrong about a selling rate, in plain words. It can still be saved with a tap."""
    sell, cost = float(row["selling_rate"]), float(row["landing_cost"])
    last = float(hint["sell"] or 0) * (kg if hint["basis"] == "per_kg" else 1)
    if sell < cost - 0.005:
        return "Lower than the purchase rate"
    if sell > cost * A.ODD_TIMES:
        return "Far above the purchase rate"
    if last and not last / A.ODD_TIMES <= sell <= last * A.ODD_TIMES:
        return "Very different from last time"
    return None


async def card_for_chat(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    """The assistant's create_purchase arguments, shown as a card (no second AI call)."""
    return (await build_card(ctx, args))[0]


async def save_card(ctx: ToolContext, draft: dict[str, Any], allow_duplicate: bool = False) -> dict[str, Any]:
    card, args = await build_card(ctx, draft)
    if not card["ready"] or args is None:
        raise HTTPException(422, {"code": "card_incomplete", "message": "The card still has things to fix.", "card": card})
    args["allow_duplicate"] = bool(allow_duplicate)
    try:
        out = await A.run_create_purchase(ctx, args)
    except ToolError as e:
        if e.code == "duplicate_purchase":
            raise HTTPException(409, {"code": e.code, "message": str(e), "can_save_anyway": True}) from e
        raise HTTPException(422, {"code": e.code, "message": str(e)}) from e
    if ctx.audit is not None:
        await ctx.audit("create_purchase", args)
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
