"""Assistant tools for sales and billing. Writes only propose; the user taps Confirm (see tool_registry)."""
from __future__ import annotations

import uuid
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import select

from app.models import Sale
from app.services import sales_service as svc
from app.services.agent_actions import _bid, _inr, _num, resolve_item
from app.services.tool_registry import ToolContext, ToolError

_C = Decimal("0.01")


def _q(v: Decimal) -> Decimal:
    return v.quantize(_C, rounding=ROUND_HALF_UP)


async def prepare_sale(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    raw = args["lines"]
    if not isinstance(raw, list) or not raw or len(raw) > svc.MAX_LINES:
        raise ToolError("bad_argument", f"lines: send between 1 and {svc.MAX_LINES} lines of item, qty, rate")
    lines: list[dict[str, Any]] = []
    subtotal = tax_total = Decimal("0")
    for i, ln in enumerate(raw, 1):
        if not isinstance(ln, dict) or not ln.get("item"):
            raise ToolError("bad_argument", f"line {i}: each line needs item and qty (rate is optional)")
        item = await resolve_item(ctx, str(ln["item"]))
        qty = Decimal(str(_num(ln.get("qty"), f"line {i} qty")))
        if qty <= 0:
            raise ToolError("bad_argument", f"line {i} ({item.name}): qty must be above 0")
        have = Decimal(str(item.current_stock or 0))
        if qty > have:
            raise ToolError("not_enough_stock", f"Only {have:g} of {item.name} in stock, cannot sell {qty:g}. Tell the user.")
        if ln.get("rate") not in (None, ""):
            rate = Decimal(str(_num(ln["rate"], f"line {i} rate")))
        else:
            rate = Decimal(str(item.default_selling_cost or item.last_selling_rate or 0))
        if rate <= 0:
            raise ToolError("rate_missing", f"No selling rate for {item.name}. Ask the user for the rate per {item.stock_unit or item.default_unit or 'unit'}.")
        tax_pct = Decimal(str(item.tax_percent or 0))
        base = _q(qty * rate)
        tax = _q(base * tax_pct / 100)
        subtotal += base
        tax_total += tax
        lines.append({"item_id": str(item.id), "item_name": item.name, "unit": item.stock_unit or item.default_unit or "", "qty": float(qty), "rate": float(rate)})
    discount = _q(Decimal(str(_num(args.get("discount") or 0, "discount"))))
    total = _q(subtotal + tax_total - discount)
    if discount < 0 or total < 0:
        raise ToolError("bad_argument", "discount cannot be negative or more than the bill")
    paid = _q(Decimal(str(_num(args.get("paid_amount") or 0, "paid_amount"))))
    if paid < 0 or paid > total:
        raise ToolError("bad_argument", f"paid_amount must be between 0 and the bill total {total}")
    mode = (str(args.get("payment_mode") or "").strip().lower()) or None
    if mode and mode not in svc.PAYMENT_MODES:
        raise ToolError("bad_argument", "payment_mode must be one of " + ", ".join(svc.PAYMENT_MODES))
    return {
        "lines": lines, "customer_name": (str(args.get("customer") or "").strip() or None), "discount": float(discount),
        "paid_amount": float(paid), "payment_mode": mode, "total": float(total), "tax_total": float(tax_total),
    }


def summarize_sale(a: dict[str, Any]) -> str:
    parts = ", ".join(f"{l['qty']:g} {l['unit']} {l['item_name']} @ {_inr(l['rate'])}".replace("  ", " ") for l in a["lines"])
    who = f" to {a['customer_name']}" if a.get("customer_name") else ""
    disc = f", discount {_inr(a['discount'])}" if a.get("discount") else ""
    paid = f"Paid {_inr(a['paid_amount'])}" if a.get("paid_amount") else "Nothing paid yet"
    if a.get("paid_amount") and a["paid_amount"] < a["total"]:
        paid += f", balance {_inr(a['total'] - a['paid_amount'])}"
    return f"Create a bill{who}: {parts}{disc}. Total {_inr(a['total'])}. {paid}. This takes the quantities out of stock."


async def run_create_sale(ctx: ToolContext, args: dict[str, Any]) -> Any:
    data = {
        "lines": [{"item_id": l["item_id"], "qty": l["qty"], "rate": l["rate"]} for l in args["lines"]],
        "customer_name": args.get("customer_name"), "discount": args.get("discount") or 0,
        "paid_amount": args.get("paid_amount") or 0, "payment_mode": args.get("payment_mode"),
        "idempotency_key": "agent:" + uuid.uuid4().hex,
    }
    try:
        s = await svc.create_sale(ctx.db, business_id=_bid(ctx), user=ctx.user, data=data)
    except svc.SaleError as e:
        raise ToolError("sale_not_created", e.message) from e
    return {"bill_number": s.bill_number, "total": float(s.total), "paid": float(s.paid_amount), "balance": float(s.total - s.paid_amount)}


async def _find_sale(ctx: ToolContext, ref: str) -> Sale:
    ref = ref.strip()
    rows = (await ctx.db.execute(select(Sale).where(Sale.business_id == _bid(ctx), Sale.bill_number.ilike(f"%{ref}%")).limit(5))).scalars().all()
    exact = [s for s in rows if s.bill_number.lower() == ref.lower()]
    rows = exact or rows
    if not rows:
        raise ToolError("sale_not_found", f"No bill '{ref}'. Ask the user for the bill number (like SB-000012).")
    if len(rows) > 1:
        raise ToolError("ambiguous_sale", "Several bills match: " + ", ".join(s.bill_number for s in rows) + ". Ask which one.")
    return rows[0]


async def prepare_payment(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    sale = await _find_sale(ctx, str(args["bill"]))
    if sale.status == "void":
        raise ToolError("sale_void", f"{sale.bill_number} is void.")
    amt = _q(Decimal(str(_num(args["amount"], "amount"))))
    due = sale.total - sale.paid_amount
    if amt <= 0 or amt > due:
        raise ToolError("bad_argument", f"amount must be above 0 and at most the balance due {due}")
    mode = (str(args.get("payment_mode") or "").strip().lower()) or None
    if mode and mode not in svc.PAYMENT_MODES:
        raise ToolError("bad_argument", "payment_mode must be one of " + ", ".join(svc.PAYMENT_MODES))
    return {"sale_id": str(sale.id), "bill": sale.bill_number, "customer": sale.customer_name, "amount": float(amt), "payment_mode": mode, "due_after": float(due - amt)}


def summarize_payment(a: dict[str, Any]) -> str:
    who = f" from {a['customer']}" if a.get("customer") else ""
    return f"Record a payment of {_inr(a['amount'])}{who} on {a['bill']}. Balance after: {_inr(a['due_after'])}."


async def run_payment(ctx: ToolContext, args: dict[str, Any]) -> Any:
    try:
        s = await svc.add_payment(ctx.db, business_id=_bid(ctx), user=ctx.user, sale_id=uuid.UUID(args["sale_id"]), amount=args["amount"], mode=args.get("payment_mode"))
    except svc.SaleError as e:
        raise ToolError("payment_not_recorded", e.message) from e
    return {"bill_number": s.bill_number, "paid": float(s.paid_amount), "balance": float(s.total - s.paid_amount)}


async def run_recent_sales(ctx: ToolContext, args: dict[str, Any]) -> Any:
    n = max(1, min(int(args.get("limit") or 8), 25))
    rows = await svc.list_sales(ctx.db, _bid(ctx), d_from=None, d_to=None, q=None, limit=n)
    return {
        "sales": [
            {"bill": s.bill_number, "date": s.sale_date.isoformat(), "customer": s.customer_name, "status": s.status,
             "total": float(s.total), "balance": float(s.total - s.paid_amount)}
            for s in rows
        ]
    }


async def run_sales_summary(ctx: ToolContext, args: dict[str, Any]) -> Any:
    from datetime import date

    try:
        a, b = date.fromisoformat(str(args["date_from"])), date.fromisoformat(str(args["date_to"]))
    except ValueError as e:
        raise ToolError("bad_argument", "dates must be YYYY-MM-DD") from e
    if b < a or (b - a).days > 366:
        raise ToolError("bad_argument", "date range must be within one year")
    return await svc.sales_totals(ctx.db, _bid(ctx), a, b)
