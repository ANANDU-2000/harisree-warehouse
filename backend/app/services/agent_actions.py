"""Agent tools for stock counts, purchases and items (Harisree Assistant).

Every write goes through the registry's propose -> user taps Confirm -> execute flow, so nothing
here changes data on its own. At PROPOSE time each tool resolves loose input ("rice 50kg", a supplier
name) into exact database rows and rejects anything ambiguous, so the confirm card shows precisely
what will be saved. Permissions: stock counts need ``stock_edit``, purchases need ``purchase_create``
(the same keys the HTTP routes enforce, since the tools call the route functions directly), and creating
an item is open to every member exactly like ``POST /catalog-items``.
"""
from __future__ import annotations

import re
import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select

from app.models import CatalogItem, ItemCategory, TradePurchase
from app.models.contacts import Supplier
from app.services.tool_registry import ToolContext, ToolError

UNITS = ("kg", "box", "piece", "bag", "tin")
MAX_LINES = 30


def _bid(ctx: ToolContext) -> uuid.UUID:
    return uuid.UUID(ctx.business_id)


def _words(text: str) -> list[str]:
    return [w.replace("%", "").replace("_", "") for w in re.split(r"\s+", (text or "").strip()) if w.strip("%_")]


def _inr(v: float) -> str:
    return f"₹{v:,.2f}".rstrip("0").rstrip(".") if v != int(v) else f"₹{int(v):,}"


def _num(v: Any, name: str) -> float:
    if isinstance(v, bool):
        raise ToolError("bad_argument", name)
    try:
        return float(v)
    except (TypeError, ValueError) as e:
        raise ToolError("bad_argument", name) from e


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
    return _pick(list(rows), ref, "item", lambda r: r.name)


async def resolve_supplier(ctx: ToolContext, ref: str) -> Supplier:
    ref = (ref or "").strip()
    if not ref:
        raise ToolError("missing_argument", "supplier")
    q = select(Supplier).where(Supplier.business_id == _bid(ctx))
    for w in _words(ref):
        q = q.where(Supplier.name.ilike(f"%{w}%"))
    rows = (await ctx.db.execute(q.order_by(func.length(Supplier.name), Supplier.name).limit(8))).scalars().all()
    return _pick(list(rows), ref, "supplier", lambda r: r.name)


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
    }


def summarize_count(a: dict[str, Any]) -> str:
    name = a.get("item_name") or f"item {a.get('item_id')}"
    unit = f" {a['unit']}" if a.get("unit") else ""
    sys = f" (system shows {a['system_qty']:g}{unit})" if "system_qty" in a else ""
    return f"Record a count of {a['counted_qty']:g}{unit} for {name}{sys}. This is an observation; system stock is not changed."


# ---------------------------------------------------------------- adjust stock (changes system stock)

async def prepare_adjust(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    delta = _num(args["change"], "change")
    if delta == 0 or abs(delta) > 10_000_000:
        raise ToolError("bad_argument", "change: give the quantity to add (positive) or remove (negative), not zero")
    item = await resolve_item(ctx, str(args["item_id"]))
    before = float(item.current_stock or 0)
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
    return f"{verb} {abs(a['change']):g}{unit} {prep} {a['item_name']}: system stock goes from {a['before']:g} to {a['after']:g}{unit}. This changes real stock."


async def run_adjust_stock(ctx: ToolContext, args: dict[str, Any]) -> Any:
    from app.routers.stock.stock_detail import update_physical_stock
    from app.schemas.stock import StockPhysicalUpdateIn

    body = StockPhysicalUpdateIn(
        counted_qty=Decimal(str(args["after"])),
        adjustment_type="correction",
        reason=str(args["reason"])[:255],
        notes="Changed by the assistant after the user confirmed",
        last_seen_stock_version=int(args["version"]),
        idempotency_key="agent:" + uuid.uuid4().hex,
    )
    try:
        out = await update_physical_stock(
            _bid(ctx), uuid.UUID(args["item_id"]), body, ctx.db, ctx.user, ctx.membership, force=False
        )
    except HTTPException as e:
        d = e.detail
        if e.status_code == 409:
            raise ToolError("stock_changed", "Stock changed while you were confirming. Ask again to use the latest number.") from e
        raise ToolError("stock_not_changed", d.get("message") if isinstance(d, dict) else str(d)) from e
    return {"item": args["item_name"], "stock_after": float(out.movement.qty_after)}


# ---------------------------------------------------------------- create item

async def prepare_item(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    from app.routers.catalog import _parse_kg_from_item_name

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

async def prepare_purchase(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    from pydantic import ValidationError

    from app.schemas.trade_purchases import TradePurchaseCreateRequest

    supplier = await resolve_supplier(ctx, str(args["supplier"]))
    raw = args["lines"]
    if not raw or len(raw) > MAX_LINES:
        raise ToolError("bad_argument", f"lines: send between 1 and {MAX_LINES} lines")
    try:
        d = date.fromisoformat(str(args.get("purchase_date") or "")) if args.get("purchase_date") else None
    except ValueError as e:
        raise ToolError("bad_argument", "purchase_date must be YYYY-MM-DD") from e
    from app.services.business_time import business_today

    d = d or business_today()
    lines: list[dict[str, Any]] = []
    for i, ln in enumerate(raw, 1):
        if not isinstance(ln, dict) or not ln.get("item"):
            raise ToolError("bad_argument", f"line {i}: each line needs item, qty and rate")
        item = await resolve_item(ctx, str(ln["item"]))
        qty = _num(ln.get("qty"), f"line {i} qty")
        unit = str(ln.get("unit") or item.default_purchase_unit or item.default_unit or "").strip().lower()
        if qty <= 0 or unit not in UNITS:
            raise ToolError("bad_argument", f"line {i} ({item.name}): need qty above 0 and a unit from {', '.join(UNITS)}")
        rate = _num(ln["rate"], f"line {i} rate") if ln.get("rate") not in (None, "") else 0.0
        if rate <= 0:
            rate = float(item.default_landing_cost or item.last_purchase_price or 0)
        if rate <= 0:
            raise ToolError("rate_missing", f"What is the rate per {unit} for {item.name}? Ask the user.")
        row: dict[str, Any] = {"catalog_item_id": str(item.id), "item_name": item.name, "qty": qty, "unit": unit, "landing_cost": rate}
        kg = float(item.default_kg_per_bag or 0)
        if unit == "bag" and kg > 0:
            row["kg_per_unit"] = kg
            row["landing_cost_per_kg"] = round(rate / kg, 4)
        lines.append(row)
    out = {
        "supplier_id": str(supplier.id),
        "supplier_name": supplier.name,
        "purchase_date": d.isoformat(),
        "lines": lines,
        "total_estimate": round(sum(x["qty"] * x["landing_cost"] for x in lines), 2),
        "request_id": uuid.uuid4().hex,
    }
    if args.get("invoice_number"):
        out["invoice_number"] = str(args["invoice_number"])[:64]
    try:  # catch schema problems now, not after the user taps Confirm
        _purchase_body(out)
    except ValidationError as e:
        msg = e.errors()[0]
        raise ToolError("invalid_purchase", f"{'.'.join(str(p) for p in msg['loc'])}: {msg['msg']}") from e
    return out


def _purchase_body(a: dict[str, Any]):
    from app.schemas.trade_purchases import TradePurchaseCreateRequest

    def line(x: dict[str, Any]) -> dict[str, Any]:  # money fields are strings: the schema rejects floats
        out = {k: str(v) if k in ("qty", "landing_cost", "kg_per_unit", "landing_cost_per_kg") else v for k, v in x.items()}
        out["qty"] = str(Decimal(str(x["qty"])))
        return out

    return TradePurchaseCreateRequest(
        purchase_date=a["purchase_date"],
        supplier_id=uuid.UUID(a["supplier_id"]),
        invoice_number=a.get("invoice_number"),
        lines=[line(x) for x in a["lines"]],
    )


def summarize_purchase(a: dict[str, Any]) -> str:
    rows = "; ".join(f"{x['qty']:g} {x['unit']} {x['item_name']} @ {_inr(x['landing_cost'])}" for x in a["lines"])
    inv = f", invoice {a['invoice_number']}" if a.get("invoice_number") else ""
    return f"Save a purchase from {a['supplier_name']} dated {a['purchase_date']}{inv}: {rows}. Total about {_inr(a['total_estimate'])}."


async def run_create_purchase(ctx: ToolContext, args: dict[str, Any]) -> Any:
    from app.routers.trade_purchases import create_trade_purchase

    try:
        out = await create_trade_purchase(
            _bid(ctx), _purchase_body(args), ctx.user, ctx.db, ctx.membership, idempotency_key="agent:" + str(args.get("request_id") or uuid.uuid4().hex)
        )
    except HTTPException as e:
        d = e.detail
        if e.status_code == 409 and isinstance(d, dict):
            raise ToolError("duplicate_purchase", f"{d.get('message')} Existing: {d.get('existing_human_id')}. Ask the user to open the app if they still want another.") from e
        raise ToolError("purchase_failed", d.get("message") if isinstance(d, dict) and d.get("message") else str(d)[:300]) from e
    return {"id": str(out.id), "human_id": out.human_id, "total_amount": float(out.total_amount or 0)}


# ---------------------------------------------------------------- reads

async def run_low_stock(ctx: ToolContext, args: dict[str, Any]) -> Any:
    return await low_stock_snapshot(ctx.db, _bid(ctx), limit=int(args.get("limit") or 15))


async def low_stock_snapshot(db, business_id: uuid.UUID, limit: int = 15) -> dict[str, Any]:
    """Items at or under their reorder level (reorder level must be set), worst first."""
    stock = func.coalesce(CatalogItem.current_stock, 0)
    level = func.coalesce(CatalogItem.reorder_level, 0)
    base = [CatalogItem.business_id == business_id, CatalogItem.deleted_at.is_(None), level > 0, stock <= level]
    total = (await db.execute(select(func.count()).select_from(CatalogItem).where(*base))).scalar_one()
    out_n = (await db.execute(select(func.count()).select_from(CatalogItem).where(*base, stock <= 0))).scalar_one()
    rows = (await db.execute(select(CatalogItem).where(*base).order_by((stock / level).asc(), CatalogItem.name).limit(max(1, min(limit, 50))))).scalars().all()
    return {
        "count": int(total),
        "out_of_stock": int(out_n),
        "items": [
            {
                "id": str(i.id),
                "name": i.name,
                "current_stock": float(i.current_stock or 0),
                "reorder_level": float(i.reorder_level or 0),
                "unit": i.stock_unit or i.default_unit,
                "out": float(i.current_stock or 0) <= 0,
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
