"""Agent tools for stock counts, purchases and items (Harisree Assistant).

Every write goes through the registry's propose -> user taps Confirm -> execute flow, so nothing
here changes data on its own. At PROPOSE time each tool resolves loose input ("rice 50kg", a supplier
name) into exact database rows and rejects anything ambiguous, so the confirm card shows precisely
what will be saved. Permissions: stock counts need ``stock_edit``, purchases need ``purchase_create``
(the same keys the HTTP routes enforce, since the tools call the route functions directly), and creating
an item is open to every member exactly like ``POST /catalog-items``.
"""
from __future__ import annotations

import difflib
import math
import re
import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from fastapi import HTTPException
from sqlalchemy import delete, func, select

from app.models import CatalogItem, ItemCategory, TradePurchase
from app.models.contacts import Supplier
from app.services.stock_in_hand import in_hand_expr, in_hand_map, in_hand_qty
from app.services.tool_registry import ToolContext, ToolError

UNITS = ("kg", "box", "piece", "bag", "tin")
WHOLE_UNITS = ("bag", "box", "tin", "piece")  # same rule as the manual purchase form
MAX_LINES = 30
_UNIT_ALIASES = {
    "kg": "kg", "kgs": "kg", "kilo": "kg", "kilos": "kg", "kilogram": "kg", "kilograms": "kg",
    "bag": "bag", "bags": "bag", "sack": "bag", "sacks": "bag",
    "box": "box", "boxes": "box", "tin": "tin", "tins": "tin",
    "piece": "piece", "pieces": "piece", "pc": "piece", "pcs": "piece",
}
ODD_DATE_AHEAD_DAYS = 7
ODD_DATE_BEHIND_DAYS = 365
ODD_TIMES = 5.0  # a price this many times more or less than expected is checked with the person


def _unit_of(v: Any) -> str:
    s = str(v or "").strip().lower().rstrip(".")
    return _UNIT_ALIASES.get(s, s)


def _basis_of(v: Any) -> str | None:
    s = re.sub(r"[\s_-]+", " ", str(v or "").strip().lower())
    if not s:
        return None
    if "kg" in s or "kilo" in s:
        return "per_kg"
    return "per_unit"


def _bid(ctx: ToolContext) -> uuid.UUID:
    return uuid.UUID(ctx.business_id)


def _words(text: str) -> list[str]:
    return [w.replace("%", "").replace("_", "") for w in re.split(r"\s+", (text or "").strip()) if w.strip("%_")]


def _inr(v: float) -> str:
    return f"₹{v:,.2f}".rstrip("0").rstrip(".") if v != int(v) else f"₹{int(v):,}"


def _num(v: Any, name: str) -> float:
    if isinstance(v, bool):
        raise ToolError("bad_argument", name)
    if isinstance(v, str):
        v = re.sub(r"(?i)rs\.?|inr|₹|,|\s", "", v)
    try:
        return float(v)
    except (TypeError, ValueError) as e:
        raise ToolError("bad_argument", name) from e


async def _not_found(ctx: ToolContext, model: Any, kind: str, ref: str, *where: Any) -> ToolError:
    names = (await ctx.db.execute(select(model.name).where(*where).limit(2000))).scalars().all()
    close = difflib.get_close_matches(ref.strip().lower(), [n.lower() for n in names], n=3, cutoff=0.6)
    by_lower = {n.lower(): n for n in names}
    hint = f" Did you mean: {'; '.join(by_lower[c] for c in close)}? Ask the user." if close else " Ask the user for the exact name."
    return ToolError(f"{kind}_not_found", f"No {kind} matches '{ref}'.{hint}")


def _pick(rows: list[Any], ref: str, kind: str, label) -> Any:
    """One row, or a ToolError whose message tells the agent what to ask the user."""
    if not rows:
        raise ToolError(f"{kind}_not_found", f"No {kind} matches '{ref}'. Search first or ask the user for the exact name.")
    exact = [r for r in rows if label(r).strip().lower() == ref.strip().lower()]
    if len(exact) == 1:
        return exact[0]
    if len(rows) == 1:
        return rows[0]
    names = "; ".join(label(r) for r in rows[:6])
    raise ToolError(f"ambiguous_{kind}", f"Several {kind}s match '{ref}': {names}. Ask the user which one, then use the exact name.")


async def resolve_item(ctx: ToolContext, ref: str) -> CatalogItem:
    ref = (ref or "").strip()
    if not ref:
        raise ToolError("missing_argument", "item")
    base = [CatalogItem.business_id == _bid(ctx), CatalogItem.deleted_at.is_(None)]
    try:
        row = (await ctx.db.execute(select(CatalogItem).where(CatalogItem.id == uuid.UUID(ref), *base))).scalar_one_or_none()
        if row is None:
            raise ToolError("item_not_found", f"No item with id {ref}.")
        return row
    except ValueError:
        pass
    q = select(CatalogItem).where(*base)
    for w in _words(ref):
        q = q.where(CatalogItem.name.ilike(f"%{w}%"))
    rows = (await ctx.db.execute(q.order_by(func.length(CatalogItem.name), CatalogItem.name).limit(8))).scalars().all()
    if not rows:
        raise await _not_found(ctx, CatalogItem, "item", ref, *base)
    return _pick(list(rows), ref, "item", lambda r: r.name)


async def resolve_supplier(ctx: ToolContext, ref: str) -> Supplier:
    ref = (ref or "").strip()
    if not ref:
        raise ToolError("missing_argument", "supplier")
    q = select(Supplier).where(Supplier.business_id == _bid(ctx))
    for w in _words(ref):
        q = q.where(Supplier.name.ilike(f"%{w}%"))
    rows = (await ctx.db.execute(q.order_by(func.length(Supplier.name), Supplier.name).limit(8))).scalars().all()
    if not rows:
        raise await _not_found(ctx, Supplier, "supplier", ref, Supplier.business_id == _bid(ctx))
    return _pick(list(rows), ref, "supplier", lambda r: r.name)


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip()).lower()


def _must_be_exact(row: Any, ref: str, kind: str) -> Any:
    """Money records never take a near match silently: 'rice' must not become 'RICE FLOUR'."""
    try:
        uuid.UUID(ref.strip())
        return row
    except ValueError:
        pass
    if _norm(row.name) != _norm(ref):
        raise ToolError(f"confirm_{kind}", f"'{ref}' is not an exact {kind} name. The closest is '{row.name}'. Ask the user whether they mean '{row.name}', then use that exact name.")
    return row


async def _categories(ctx: ToolContext) -> list[ItemCategory]:
    return list((await ctx.db.execute(select(ItemCategory).where(ItemCategory.business_id == _bid(ctx)).order_by(ItemCategory.name))).scalars().all())


# ---------------------------------------------------------------- physical count

async def prepare_count(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    qty = _num(args["counted_qty"], "counted_qty")
    if qty < 0 or qty > 10_000_000:
        raise ToolError("bad_argument", "counted_qty")
    item = await resolve_item(ctx, str(args["item_id"]))
    return {
        "item_id": str(item.id),
        "counted_qty": qty,
        "item_name": item.name,
        "unit": item.stock_unit or item.default_unit or "",
        "system_qty": float(item.current_stock or 0),
        "expected_qty": float(await in_hand_qty(ctx.db, _bid(ctx), item.id)),
    }


def summarize_count(a: dict[str, Any]) -> str:
    name = a.get("item_name") or f"item {a.get('item_id')}"
    unit = f" {a['unit']}" if a.get("unit") else ""
    exp = f" (expected {a['expected_qty']:g}{unit})" if "expected_qty" in a else ""
    return f"Record a count of {a['counted_qty']:g}{unit} for {name}{exp}. In hand becomes {a['counted_qty']:g}; System stock is not changed."


# ---------------------------------------------------------------- adjust stock (changes system stock)

async def prepare_adjust(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    delta = _num(args["change"], "change")
    if delta == 0 or abs(delta) > 10_000_000:
        raise ToolError("bad_argument", "change: give the quantity to add (positive) or remove (negative), not zero")
    item = await resolve_item(ctx, str(args["item_id"]))
    before = float(await in_hand_qty(ctx.db, _bid(ctx), item.id))
    after = round(before + delta, 3)
    if after < 0:
        raise ToolError("negative_stock", f"{item.name} has {before:g}; removing {abs(delta):g} would go below zero. Tell the user the current stock.")
    default_reason = "Stock added via assistant" if delta > 0 else "Stock removed via assistant"
    reason = re.sub(r"\s+", " ", str(args.get("reason") or "").strip())[:200] or default_reason
    return {
        "item_id": str(item.id),
        "item_name": item.name,
        "unit": item.stock_unit or item.default_unit or "",
        "change": delta,
        "before": before,
        "after": after,
        "version": int(item.stock_version or 0),
        "reason": reason,
    }


def summarize_adjust(a: dict[str, Any]) -> str:
    unit = f" {a['unit']}" if a.get("unit") else ""
    verb = "Add" if a["change"] > 0 else "Remove"
    prep = "to" if a["change"] > 0 else "from"
    return f"{verb} {abs(a['change']):g}{unit} {prep} {a['item_name']}: stock in hand goes from {a['before']:g} to {a['after']:g}{unit}. This changes real stock."


async def run_adjust_stock(ctx: ToolContext, args: dict[str, Any]) -> Any:
    from app.services.realtime_events import publish_business_event
    from app.services.stock_movement_service import NegativeStockError, StaleStockVersionError, apply_stock_movement

    # Add or remove a quantity (not "set to"), so the last shelf count still applies to in hand.
    item_id = uuid.UUID(args["item_id"])
    try:
        out = await apply_stock_movement(
            ctx.db, business_id=_bid(ctx), item_id=item_id, user=ctx.user, movement_kind="correction", mode="delta",
            qty=Decimal(str(args["change"])), reason=str(args["reason"])[:255],
            notes="Changed by the assistant after the user confirmed", source_type="assistant",
            idempotency_key="agent:" + uuid.uuid4().hex, last_seen_stock_version=int(args["version"]),
        )
    except StaleStockVersionError as e:
        raise ToolError("stock_changed", "Stock changed while you were confirming. Ask again to use the latest number.") from e
    except (NegativeStockError, ValueError) as e:
        raise ToolError("stock_not_changed", str(e)) from e
    await ctx.db.commit()
    publish_business_event(_bid(ctx), "stock.changed", {"item_id": str(item_id), "kind": "correction"})
    return {"item": args["item_name"], "stock_after": float(await in_hand_qty(ctx.db, _bid(ctx), item_id))}


# ---------------------------------------------------------------- create item

async def prepare_item(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    from app.routers.catalog import _parse_kg_from_item_name

    if args.get("lines"):
        raise ToolError("bad_argument", "one item at a time here: send name and unit")
    name = re.sub(r"\s+", " ", str(args["name"]).strip())
    if not name or len(name) > 200:
        raise ToolError("bad_argument", "name")
    unit = str(args["unit"]).strip().lower()
    if unit not in UNITS:
        raise ToolError("bad_argument", f"unit must be one of {', '.join(UNITS)}")
    kg = args.get("kg_per_bag")
    kg = _num(kg, "kg_per_bag") if kg is not None else None
    if unit == "bag":
        kg = kg or _parse_kg_from_item_name(name)
        if not kg or kg <= 0:
            raise ToolError("missing_argument", "kg_per_bag: bag items need the weight of one bag in kg (for example 50). Ask the user.")
    cats = await _categories(ctx)
    ref = str(args.get("category") or "").strip()
    if not ref:
        raise ToolError("category_needed", "Which category should it go in? Options: " + ", ".join(c.name for c in cats[:15]))
    matches = [c for c in cats if all(w.lower() in c.name.lower() for w in _words(ref))]
    cat = _pick(matches, ref, "category", lambda c: c.name)
    dup = (
        await ctx.db.execute(
            select(CatalogItem.name).where(
                CatalogItem.business_id == _bid(ctx), CatalogItem.deleted_at.is_(None), func.lower(CatalogItem.name) == name.lower()
            ).limit(1)
        )
    ).scalar_one_or_none()
    if dup:
        raise ToolError("already_exists", f"An item named '{dup}' already exists. Use it instead of creating another.")
    out: dict[str, Any] = {"name": name, "unit": unit, "category_id": str(cat.id), "category_name": cat.name}
    if kg:
        out["kg_per_bag"] = kg
    return out


def summarize_item(a: dict[str, Any]) -> str:
    kg = f", {a['kg_per_bag']:g} kg per bag" if a.get("kg_per_bag") else ""
    return f"Create item '{a['name']}' (unit: {a['unit']}{kg}) in category {a.get('category_name') or a.get('category_id')}."


async def run_create_item(ctx: ToolContext, args: dict[str, Any]) -> Any:
    from app.routers.catalog import CatalogItemCreate, create_catalog_item

    body = CatalogItemCreate(
        category_id=uuid.UUID(args["category_id"]),
        name=args["name"],
        default_unit=args["unit"],
        default_kg_per_bag=args.get("kg_per_bag"),
    )
    try:
        out = await create_catalog_item(_bid(ctx), ctx.membership, ctx.db, body)
    except HTTPException as e:
        d = e.detail
        raise ToolError("item_not_created", d.get("message") if isinstance(d, dict) else str(d)) from e
    return {"id": str(out.id), "name": out.name, "item_code": getattr(out, "item_code", None)}


# ---------------------------------------------------------------- create purchase

def _fallback_rate(item: CatalogItem, unit: str, kg: float) -> float | None:
    """The item's saved rate, converted to the unit asked for. None when it cannot be converted safely
    (a bag rate must never be reused as a kg rate)."""
    from app.services.item_checks import unit_in_doubt

    price = float(item.default_landing_cost or item.last_purchase_price or 0)
    if price <= 0 or unit_in_doubt(item):
        return None  # "SUGAR 50 KG" kept in kg: nobody can say if its price is for a kg or for a bag
    base = _unit_of(item.default_purchase_unit or item.default_unit)
    if unit == base:
        return price
    if unit == "kg" and base == "bag" and kg > 0:
        return price / kg
    if unit == "bag" and base == "kg" and kg > 0:
        return price * kg
    return None


def convert_price(price: float | None, unit: str, kg: float, to_unit: str, to_kg: float) -> float | None:
    """A price per ``unit`` said per ``to_unit``. None when it cannot be turned over safely."""
    if not price or price <= 0:
        return None
    if unit == to_unit:
        return price / kg * to_kg if unit == "bag" and kg > 0 and to_kg > 0 and abs(kg - to_kg) > 0.001 else price
    if unit == "bag" and to_unit == "kg" and kg > 0:
        return price / kg
    if unit == "kg" and to_unit == "bag" and to_kg > 0:
        return price * to_kg
    return None


def _selling(label: str, ln: dict[str, Any], unit: str, kg: float, basis: str | None, cost: float) -> dict[str, Any]:
    """The selling rate of a line, kept per unit like the purchase form does. {} when none was given."""
    if ln.get("selling_rate") in (None, ""):
        return {}
    sell = _num(ln["selling_rate"], "selling_rate")
    if not math.isfinite(sell) or sell < 0:
        raise ToolError("selling_rate_bad", f"{label}: the selling rate must be above 0. Ask the user.")
    if sell == 0:
        return {}
    if unit != "bag":
        return {"selling_rate": round(sell, 2), "selling_shown": sell, "selling_basis": f"per {unit}"}
    said = _basis_of(ln.get("selling_rate_basis"))
    per_kg = (said or basis) == "per_kg"
    if per_kg and kg <= 0:
        raise ToolError("kg_per_bag_missing", f"{label}: how many kg is one bag? Ask the user.")
    if said is None and kg > 0 and cost > 0:
        # Not said per bag or per kg: it is read like the purchase rate, unless only the other way makes sense.
        as_bag, as_kg = sell / cost, sell * kg / cost
        mine, other = (as_kg, as_bag) if per_kg else (as_bag, as_kg)
        if not 1 / ODD_TIMES <= mine <= ODD_TIMES and 1 / ODD_TIMES <= other <= ODD_TIMES:
            raise ToolError("selling_basis_missing", f"{label}: is the selling rate {_inr(sell)} per bag or per kg? Ask the user and send selling_rate_basis.")
    return {"selling_rate": round(sell * kg if per_kg else sell, 2), "selling_shown": sell, "selling_basis": "per kg" if per_kg else "per bag"}


async def _purchase_line(ctx: ToolContext, i: int, ln: Any, seen: set, gst_inclusive: bool) -> dict[str, Any]:
    from app.services.purchase_line_unit_validation import validate_purchase_line_unit

    if not isinstance(ln, dict) or not ln.get("item"):
        raise ToolError("bad_argument", f"line {i}: each line needs item, qty and rate")
    ref = str(ln["item"])
    item = _must_be_exact(await resolve_item(ctx, ref), ref, "item")
    label = item.name
    qty = _num(ln.get("qty"), f"line {i} qty")
    unit = _unit_of(ln.get("unit") or item.default_purchase_unit or item.default_unit)
    if qty <= 0 or unit not in UNITS:
        raise ToolError("bad_argument", f"{label}: need a quantity above 0 and a unit from {', '.join(UNITS)}")
    if unit in WHOLE_UNITS and qty != int(qty):
        raise ToolError("bad_argument", f"{label}: the quantity must be a whole number of {unit}s ({qty:g} is not allowed). Ask the user.")
    if (item.id, unit) in seen:
        raise ToolError("bad_argument", f"{label} is listed twice in {unit}. Put it on one line with the total quantity.")
    seen.add((item.id, unit))
    msg = validate_purchase_line_unit(item, unit)
    if msg:
        raise ToolError("bad_unit", msg)
    kg = float(item.default_kg_per_bag or 0)
    basis = _basis_of(ln.get("rate_basis"))
    source = "stated"
    if ln.get("rate") in (None, ""):
        rate = _fallback_rate(item, unit, kg)
        if rate is None:
            raise ToolError("rate_missing", f"{label}: what is the rate per {unit}? Ask the user.")
        basis, source = "per_unit", "saved rate"
    else:
        rate = _num(ln["rate"], f"line {i} rate")
        if rate <= 0:
            raise ToolError("rate_missing", f"{label}: the rate must be above 0. Ask the user.")
        if unit == "bag" and basis is None:
            raise ToolError("rate_basis_missing", f"{label}: is the rate {_inr(rate)} per bag or per kg? Ask the user and send rate_basis.")
    R = Decimal(str(rate))
    row: dict[str, Any] = {"catalog_item_id": str(item.id), "item_name": label, "qty": qty, "unit": unit, "rate_source": source}
    if unit == "bag" and basis == "per_kg":
        if kg <= 0:
            raise ToolError("kg_per_bag_missing", f"{label}: how many kg is one bag? Ask the user.")
        row.update(landing_cost=float(round(R * Decimal(str(kg)), 4)), kg_per_unit=kg, landing_cost_per_kg=float(R), rate_basis="per kg")
    elif unit == "bag":
        row.update(landing_cost=float(R), rate_basis="per bag")
        if kg > 0:
            row.update(kg_per_unit=kg, landing_cost_per_kg=round(float(R) / kg, 4))
    else:
        row.update(landing_cost=float(R), rate_basis=f"per {unit}")
    row.update(_selling(label, ln, unit, kg, basis, row["landing_cost"]))
    tax = float(item.tax_percent or 0)
    if tax > 0:
        row.update(tax_percent=tax, tax_mode="inclusive" if gst_inclusive else "exclusive")
    if item.hsn_code:
        row["hsn_code"] = item.hsn_code
    return row


def _combine(problems: list[ToolError]) -> ToolError:
    if len(problems) == 1:
        return problems[0]
    parts = " ".join(f"{n}) {str(e)}" for n, e in enumerate(problems, 1))
    return ToolError("needs_details", f"Several things are missing or wrong. Ask the user about ALL of them in one message: {parts}")


async def prepare_purchase(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    from pydantic import ValidationError

    from app.models.agent_pending_action import AgentPendingAction
    from app.services.business_time import business_today
    from app.services.trade_preview_service import build_trade_purchase_preview, build_trade_purchase_validate

    problems: list[ToolError] = []
    supplier = None
    try:
        sref = str(args["supplier"])
        supplier = _must_be_exact(await resolve_supplier(ctx, sref), sref, "supplier")
    except ToolError as e:
        problems.append(e)
    raw = args["lines"]
    if not raw or len(raw) > MAX_LINES:
        raise ToolError("bad_argument", f"lines: send between 1 and {MAX_LINES} lines")
    today = business_today()
    try:
        d = date.fromisoformat(str(args.get("purchase_date") or "")) if args.get("purchase_date") else None
    except ValueError as e:
        raise ToolError("bad_argument", "purchase_date must be YYYY-MM-DD") from e
    d = d or today
    if not args.get("confirm_date") and (d > today + timedelta(days=ODD_DATE_AHEAD_DAYS) or d < today - timedelta(days=ODD_DATE_BEHIND_DAYS)):
        problems.append(ToolError("odd_date", f"{d.isoformat()} is far from today ({today.isoformat()}). Ask the user to confirm this date, then send confirm_date=true."))
    gst_inclusive = bool(args.get("gst_inclusive"))
    lines: list[dict[str, Any]] = []
    seen: set = set()
    for i, ln in enumerate(raw, 1):
        try:
            lines.append(await _purchase_line(ctx, i, ln, seen, gst_inclusive))
        except ToolError as e:
            problems.append(e)
    if problems:
        raise _combine(problems)
    out: dict[str, Any] = {
        "supplier_id": str(supplier.id),
        "supplier_name": supplier.name,
        "purchase_date": d.isoformat(),
        "lines": lines,
        "request_id": uuid.uuid4().hex,
    }
    if args.get("invoice_number"):
        out["invoice_number"] = str(args["invoice_number"])[:64]
    if args.get("allow_duplicate"):
        out["allow_duplicate"] = True
    try:  # the real total comes from the same code the purchase form uses, and schema problems show now, not after Confirm
        body = _purchase_body(out)
        check = build_trade_purchase_validate(body)
        if not check.ok:
            e0 = (check.errors or [{}])[0]
            raise ToolError("invalid_purchase", str(e0.get("msg") or e0.get("message") or e0)[:300])
        out["total_estimate"] = float(build_trade_purchase_preview(body).total_amount)
    except ValidationError as e:
        msg = e.errors()[0]
        raise ToolError("invalid_purchase", f"{'.'.join(str(p) for p in msg['loc'])}: {msg['msg']}") from e
    # A corrected card replaces the older one: only one purchase card per user can be confirmed.
    await ctx.db.execute(
        delete(AgentPendingAction).where(
            AgentPendingAction.business_id == _bid(ctx),
            AgentPendingAction.user_id == uuid.UUID(ctx.user_id),
            AgentPendingAction.tool == "create_purchase",
            AgentPendingAction.source.is_(None),  # what ChatGPT or Claude prepared goes on waiting
        )
    )
    return out


_DISPLAY_ONLY = ("rate_basis", "rate_source", "selling_shown", "selling_basis")


def _purchase_body(a: dict[str, Any]):
    from app.schemas.trade_purchases import TradePurchaseCreateRequest

    def line(x: dict[str, Any]) -> dict[str, Any]:  # money fields are strings: the schema rejects floats
        out = {
            k: str(v) if k in ("qty", "landing_cost", "kg_per_unit", "landing_cost_per_kg", "tax_percent", "selling_rate") else v
            for k, v in x.items()
            if k not in _DISPLAY_ONLY
        }
        out["qty"] = str(Decimal(str(x["qty"])))
        return out

    t = a.get("terms") or {}  # broker and payment terms, filled by the purchase card
    extra: dict[str, Any] = {}
    if t.get("broker_id"):
        extra["broker_id"] = uuid.UUID(str(t["broker_id"]))
    for k in ("payment_days", "discount", "commission_percent", "commission_money", "freight_amount", "freight_type"):
        if t.get(k) not in (None, ""):
            extra[k] = str(t[k]) if k in ("discount", "commission_percent", "commission_money", "freight_amount") else t[k]
    if t.get("commission_mode") and ("commission_percent" in extra or "commission_money" in extra):
        extra["commission_mode"] = t["commission_mode"]
    return TradePurchaseCreateRequest(
        purchase_date=a["purchase_date"],
        supplier_id=uuid.UUID(a["supplier_id"]),
        invoice_number=a.get("invoice_number"),
        force_duplicate=bool(a.get("allow_duplicate")),
        lines=[line(x) for x in a["lines"]],
        **extra,
    )


def summarize_purchase(a: dict[str, Any]) -> str:
    def row(x: dict[str, Any]) -> str:
        basis = x.get("rate_basis") or f"per {x['unit']}"
        extra = ""
        bag_per_kg = x["unit"] == "bag" and x.get("rate_basis") == "per kg"
        if bag_per_kg and x.get("kg_per_unit"):
            extra = f" ({_inr(x['landing_cost'])} per bag of {x['kg_per_unit']:g} kg)"
        elif x["unit"] == "bag" and x.get("rate_basis") == "per bag" and x.get("landing_cost_per_kg"):
            extra = f" (about {_inr(x['landing_cost_per_kg'])} per kg)"
        gst = f", GST {x['tax_percent']:g}% {'included' if x.get('tax_mode') == 'inclusive' else 'extra'}" if x.get("tax_percent") else ""
        rate = _inr(x["landing_cost_per_kg"] if bag_per_kg else x["landing_cost"])
        saved = " (saved rate)" if x.get("rate_source") == "saved rate" else ""
        sell = f", selling {_inr(x['selling_shown'])} {x['selling_basis']}" if x.get("selling_rate") else ""
        return f"{x['qty']:g} {x['unit']} {x['item_name']} @ {rate} {basis}{extra}{saved}{gst}{sell}"

    inv = f", invoice {a['invoice_number']}" if a.get("invoice_number") else ""
    dup = " Saving even if a similar purchase exists." if a.get("allow_duplicate") else ""
    return (
        f"Save a purchase from {a['supplier_name']} dated {a['purchase_date']}{inv}: {'; '.join(row(x) for x in a['lines'])}. "
        f"Total {_inr(a['total_estimate'])}.{dup} Stock changes only after the delivery is verified and added to stock."
    )


def _detail_text(d: Any) -> str:
    if isinstance(d, dict):
        return str(d.get("message") or d.get("detail") or d)[:300]
    if isinstance(d, list) and d:
        first = d[0]
        return str(first.get("msg") if isinstance(first, dict) else first)[:300]
    return str(d)[:300]


async def run_create_purchase(ctx: ToolContext, args: dict[str, Any]) -> Any:
    from app.routers.trade_purchases import create_trade_purchase

    try:
        out = await create_trade_purchase(
            _bid(ctx), _purchase_body(args), ctx.user, ctx.db, ctx.membership, idempotency_key="agent:" + str(args.get("request_id") or uuid.uuid4().hex)
        )
    except HTTPException as e:
        d = e.detail
        if e.status_code == 409 and isinstance(d, dict) and d.get("code") != "purchase_in_progress":
            raise ToolError("duplicate_purchase", f"A similar purchase already exists ({d.get('existing_human_id')}). {d.get('message') or ''}".strip()) from e
        if e.status_code == 409:
            raise ToolError("purchase_in_progress", "This purchase is already being saved. Wait a moment and check the purchase list.") from e
        raise ToolError("purchase_failed", _detail_text(d)) from e
    return {
        "id": str(out.id),
        "human_id": out.human_id,
        "total_amount": float(out.total_amount or 0),
        "note": "Saved. Stock changes only after the delivery is verified and added to stock.",
    }


# ---------------------------------------------------------------- reads

async def run_low_stock(ctx: ToolContext, args: dict[str, Any]) -> Any:
    return await low_stock_snapshot(ctx.db, _bid(ctx), limit=int(args.get("limit") or 15))


async def low_stock_snapshot(db, business_id: uuid.UUID, limit: int = 15) -> dict[str, Any]:
    """Items at or under their reorder level (reorder level must be set), worst first."""
    stock = in_hand_expr()
    level = func.coalesce(CatalogItem.reorder_level, 0)
    base = [CatalogItem.business_id == business_id, CatalogItem.deleted_at.is_(None), level > 0, stock <= level]
    total = (await db.execute(select(func.count()).select_from(CatalogItem).where(*base))).scalar_one()
    out_n = (await db.execute(select(func.count()).select_from(CatalogItem).where(*base, stock <= 0))).scalar_one()
    rows = (await db.execute(select(CatalogItem).where(*base).order_by((stock / level).asc(), CatalogItem.name).limit(max(1, min(limit, 50))))).scalars().all()
    hand = await in_hand_map(db, business_id, [i.id for i in rows])
    return {
        "count": int(total),
        "out_of_stock": int(out_n),
        "items": [
            {
                "id": str(i.id),
                "name": i.name,
                "current_stock": float(hand[i.id]),
                "reorder_level": float(i.reorder_level or 0),
                "unit": i.stock_unit or i.default_unit,
                "out": hand[i.id] <= 0,
            }
            for i in rows
        ],
    }


async def run_recent_purchases(ctx: ToolContext, args: dict[str, Any]) -> Any:
    n = max(1, min(int(args.get("limit") or 8), 25))
    rows = (
        await ctx.db.execute(
            select(TradePurchase, Supplier.name)
            .join(Supplier, Supplier.id == TradePurchase.supplier_id)
            .where(TradePurchase.business_id == _bid(ctx), TradePurchase.status != "deleted")
            .order_by(TradePurchase.purchase_date.desc(), TradePurchase.created_at.desc())
            .limit(n)
        )
    ).all()
    return {
        "purchases": [
            {
                "id": str(p.id),
                "human_id": p.human_id,
                "date": p.purchase_date.isoformat(),
                "supplier": sname,
                "status": p.status,
                "delivery_status": p.delivery_status,
                "total_amount": float(p.total_amount or 0),
            }
            for p, sname in rows
        ]
    }
