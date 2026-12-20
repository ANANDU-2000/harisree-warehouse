"""Sales and billing. A saved bill takes its quantities out of stock in the same transaction, a void puts them back.

The backend is the source of truth for every total: the web and the assistant only send item, qty and rate.
Rates are per stock unit and exclude tax; ``total = subtotal + tax - discount``.
"""
from __future__ import annotations

import re
import uuid
from datetime import date, datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import CatalogItem, Sale, SaleLine, SalePayment, User
from app.models.sale import Customer
from app.services.realtime_events import publish_business_event
from app.services.stock_movement_service import NegativeStockError, apply_stock_movement
from app.services.unit_normalization import catalog_stock_unit

MAX_LINES = 50
PAYMENT_MODES = ("cash", "upi", "card", "bank", "credit")
_C = Decimal("0.01")


class SaleError(Exception):
    """A rule the user can fix (message is safe to show)."""

    def __init__(self, code: str, message: str, status: int = 422):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def _q(v: Decimal) -> Decimal:
    return v.quantize(_C, rounding=ROUND_HALF_UP)


def _dec(v: Any, name: str) -> Decimal:
    try:
        d = Decimal(str(v))
    except Exception as e:  # noqa: BLE001
        raise SaleError("bad_number", f"{name} is not a number") from e
    if not d.is_finite():
        raise SaleError("bad_number", f"{name} is not a number")
    return d


async def _next_bill_number(db: AsyncSession, business_id: uuid.UUID) -> str:
    rows = (await db.execute(select(Sale.bill_number).where(Sale.business_id == business_id))).scalars().all()
    top = 0
    for b in rows:
        m = re.search(r"(\d+)$", b or "")
        if m:
            top = max(top, int(m.group(1)))
    return f"SB-{top + 1:06d}"


async def _customer(db: AsyncSession, business_id: uuid.UUID, name: str | None, phone: str | None) -> Customer | None:
    name = re.sub(r"\s+", " ", (name or "").strip())
    if not name:
        return None
    hit = (
        await db.execute(
            select(Customer).where(Customer.business_id == business_id, func.lower(Customer.name) == name.lower()).limit(1)
        )
    ).scalar_one_or_none()
    if hit:
        if phone and not hit.phone:
            hit.phone = phone.strip()[:32]
        return hit
    c = Customer(business_id=business_id, name=name[:200], phone=(phone or "").strip()[:32] or None)
    db.add(c)
    await db.flush()
    return c


async def create_sale(db: AsyncSession, *, business_id: uuid.UUID, user: User, data: dict[str, Any]) -> Sale:
    """data: lines[{item_id, qty, rate?, tax_percent?}], customer_name?, customer_phone?, discount?, paid_amount?,
    payment_mode?, sale_date?, notes?, idempotency_key?"""
    idem = (data.get("idempotency_key") or "").strip() or None
    if idem:
        prior = (await db.execute(select(Sale).where(Sale.business_id == business_id, Sale.idempotency_key == idem))).scalar_one_or_none()
        if prior is not None:
            return await get_sale(db, business_id, prior.id)  # type: ignore[return-value]
    raw = data.get("lines") or []
    if not raw:
        raise SaleError("no_lines", "Add at least one item to the bill")
    if len(raw) > MAX_LINES:
        raise SaleError("too_many_lines", f"A bill can have at most {MAX_LINES} lines")

    sale_id = uuid.uuid4()
    lines: list[SaleLine] = []
    subtotal = tax_total = Decimal("0")
    wanted: dict[uuid.UUID, Decimal] = {}
    for i, ln in enumerate(raw, 1):
        try:
            item_id = uuid.UUID(str(ln.get("item_id")))
        except ValueError as e:
            raise SaleError("bad_item", f"Line {i}: choose an item from the catalog") from e
        item = (
            await db.execute(select(CatalogItem).where(CatalogItem.id == item_id, CatalogItem.business_id == business_id, CatalogItem.deleted_at.is_(None)))
        ).scalar_one_or_none()
        if item is None:
            raise SaleError("item_not_found", f"Line {i}: item not found", 404)
        qty = _dec(ln.get("qty"), f"Line {i} quantity")
        if qty <= 0 or qty > Decimal("10000000"):
            raise SaleError("bad_qty", f"Line {i} ({item.name}): quantity must be above 0")
        rate_raw = ln.get("rate")
        rate = _dec(rate_raw, f"Line {i} rate") if rate_raw not in (None, "") else (item.default_selling_cost or item.last_selling_rate or Decimal("0"))
        if rate < 0:
            raise SaleError("bad_rate", f"Line {i} ({item.name}): rate cannot be negative")
        if rate == 0:
            raise SaleError("rate_missing", f"Line {i} ({item.name}): no selling rate set. Enter the rate.")
        tax_pct = _dec(ln["tax_percent"], f"Line {i} tax") if ln.get("tax_percent") not in (None, "") else (item.tax_percent or Decimal("0"))
        if tax_pct < 0 or tax_pct > 100:
            raise SaleError("bad_tax", f"Line {i}: tax must be between 0 and 100")
        base = _q(qty * rate)
        tax = _q(base * tax_pct / 100)
        subtotal += base
        tax_total += tax
        wanted[item_id] = wanted.get(item_id, Decimal("0")) + qty
        lines.append(
            SaleLine(
                id=uuid.uuid4(), sale_id=sale_id, position=i, item_id=item_id, item_name=item.name,
                unit=catalog_stock_unit(item), qty=qty, rate=_q(rate), tax_percent=tax_pct,
                line_total=base + tax, cost_per_unit=item.last_purchase_price,
            )
        )
    discount = _q(_dec(data.get("discount") or 0, "Discount"))
    if discount < 0 or discount > subtotal + tax_total:
        raise SaleError("bad_discount", "Discount cannot be negative or more than the bill")
    total = _q(subtotal + tax_total - discount)
    paid = _q(_dec(data.get("paid_amount") or 0, "Paid amount"))
    if paid < 0 or paid > total:
        raise SaleError("bad_paid", f"Paid amount must be between 0 and the bill total ({total})")
    mode = (data.get("payment_mode") or "").strip().lower() or None
    if mode and mode not in PAYMENT_MODES:
        raise SaleError("bad_mode", "Payment mode must be one of: " + ", ".join(PAYMENT_MODES))
    sale_date = data.get("sale_date")
    if isinstance(sale_date, str):
        try:
            sale_date = date.fromisoformat(sale_date)
        except ValueError as e:
            raise SaleError("bad_date", "Sale date must be YYYY-MM-DD") from e
    if sale_date is None:
        from app.services.business_time import business_today

        sale_date = business_today()

    cust = await _customer(db, business_id, data.get("customer_name"), data.get("customer_phone"))
    sale = Sale(
        id=sale_id, business_id=business_id, bill_number=await _next_bill_number(db, business_id), sale_date=sale_date,
        customer_id=cust.id if cust else None, customer_name=cust.name if cust else None,
        subtotal=subtotal, discount=discount, tax_total=tax_total, total=total, paid_amount=paid, payment_mode=mode,
        status="active", notes=(data.get("notes") or "").strip()[:500] or None, idempotency_key=idem, created_by=user.id,
    )
    sale.lines = lines
    if paid > 0:
        sale.payments = [SalePayment(id=uuid.uuid4(), sale_id=sale_id, amount=paid, mode=mode, created_by=user.id)]
    db.add(sale)
    await db.flush()
    try:
        for ln in lines:
            await apply_stock_movement(
                db, business_id=business_id, item_id=ln.item_id, user=user, movement_kind="sale", mode="delta",
                qty=-ln.qty, reason=f"Sale {sale.bill_number}", source_type="sale", source_id=sale_id,
                idempotency_key=f"sale:{sale_id}:{ln.position}",
            )
    except NegativeStockError as e:
        await db.rollback()
        raise SaleError("not_enough_stock", f"Not enough stock of {e.item_name}: {e.current_qty:g} {e.unit or ''} available".strip()) from e
    await db.commit()
    for item_id in wanted:
        publish_business_event(business_id, "stock.changed", {"item_id": str(item_id), "kind": "sale", "sale_id": str(sale_id)})
    return await get_sale(db, business_id, sale_id)  # type: ignore[return-value]


async def get_sale(db: AsyncSession, business_id: uuid.UUID, sale_id: uuid.UUID) -> Sale | None:
    return (
        await db.execute(
            select(Sale).where(Sale.id == sale_id, Sale.business_id == business_id)
            .options(selectinload(Sale.lines), selectinload(Sale.payments)).execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()


async def void_sale(db: AsyncSession, *, business_id: uuid.UUID, user: User, sale_id: uuid.UUID, reason: str) -> Sale:
    sale = await get_sale(db, business_id, sale_id)
    if sale is None:
        raise SaleError("not_found", "Bill not found", 404)
    if sale.status == "void":
        raise SaleError("already_void", "This bill is already void", 409)
    reason = re.sub(r"\s+", " ", (reason or "").strip())[:255]
    if not reason:
        raise SaleError("reason_needed", "Give a reason for voiding the bill")
    for ln in sale.lines:
        if ln.item_id is None:
            continue
        await apply_stock_movement(
            db, business_id=business_id, item_id=ln.item_id, user=user, movement_kind="correction", mode="delta",
            qty=ln.qty, reason=f"Void of {sale.bill_number}: {reason}"[:255], source_type="sale_void", source_id=sale.id,
            idempotency_key=f"salevoid:{sale.id}:{ln.position}",
        )
    sale.status, sale.voided_at, sale.voided_by, sale.void_reason = "void", datetime.now(timezone.utc), user.id, reason
    await db.commit()
    for ln in sale.lines:
        if ln.item_id:
            publish_business_event(business_id, "stock.changed", {"item_id": str(ln.item_id), "kind": "sale_void", "sale_id": str(sale.id)})
    return await get_sale(db, business_id, sale_id)  # type: ignore[return-value]


async def add_payment(db: AsyncSession, *, business_id: uuid.UUID, user: User, sale_id: uuid.UUID, amount: Any, mode: str | None) -> Sale:
    sale = await get_sale(db, business_id, sale_id)
    if sale is None:
        raise SaleError("not_found", "Bill not found", 404)
    if sale.status == "void":
        raise SaleError("void", "This bill is void", 409)
    amt = _q(_dec(amount, "Amount"))
    due = sale.total - sale.paid_amount
    if amt <= 0 or amt > due:
        raise SaleError("bad_amount", f"Amount must be above 0 and at most the balance due ({due})")
    m = (mode or "").strip().lower() or None
    if m and m not in PAYMENT_MODES:
        raise SaleError("bad_mode", "Payment mode must be one of: " + ", ".join(PAYMENT_MODES))
    db.add(SalePayment(id=uuid.uuid4(), sale_id=sale.id, amount=amt, mode=m, created_by=user.id))
    sale.paid_amount = sale.paid_amount + amt
    await db.commit()
    return await get_sale(db, business_id, sale_id)  # type: ignore[return-value]


async def list_sales(db: AsyncSession, business_id: uuid.UUID, *, d_from: date | None, d_to: date | None, q: str | None, limit: int, offset: int = 0) -> list[Sale]:
    stmt = select(Sale).where(Sale.business_id == business_id).options(selectinload(Sale.lines), selectinload(Sale.payments))
    if d_from:
        stmt = stmt.where(Sale.sale_date >= d_from)
    if d_to:
        stmt = stmt.where(Sale.sale_date <= d_to)
    if q and q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(Sale.bill_number.ilike(like) | Sale.customer_name.ilike(like))
    stmt = stmt.order_by(Sale.sale_date.desc(), Sale.created_at.desc()).limit(max(1, min(limit, 200))).offset(max(0, offset))
    return list((await db.execute(stmt)).scalars().all())


async def sales_totals(db: AsyncSession, business_id: uuid.UUID, d_from: date, d_to: date) -> dict[str, Any]:
    """Totals for active bills in [d_from, d_to]: bills, revenue, tax, paid, due, profit (where cost is known), top items."""
    ok = [Sale.business_id == business_id, Sale.status == "active", Sale.sale_date >= d_from, Sale.sale_date <= d_to]
    n, total, tax, paid = (
        await db.execute(select(func.count(), func.coalesce(func.sum(Sale.total), 0), func.coalesce(func.sum(Sale.tax_total), 0), func.coalesce(func.sum(Sale.paid_amount), 0)).where(*ok))
    ).one()
    prof = (
        await db.execute(
            select(func.coalesce(func.sum(SaleLine.qty * (SaleLine.rate - func.coalesce(SaleLine.cost_per_unit, SaleLine.rate))), 0))
            .join(Sale, Sale.id == SaleLine.sale_id).where(*ok)
        )
    ).scalar_one()
    top = (
        await db.execute(
            select(SaleLine.item_name, func.sum(SaleLine.qty), func.sum(SaleLine.line_total))
            .join(Sale, Sale.id == SaleLine.sale_id).where(*ok).group_by(SaleLine.item_name)
            .order_by(func.sum(SaleLine.line_total).desc()).limit(5)
        )
    ).all()
    return {
        "bills": int(n), "total": round(float(total), 2), "tax": round(float(tax), 2), "paid": round(float(paid), 2),
        "due": round(float(total) - float(paid), 2), "profit": round(float(prof), 2),
        "top_items": [{"name": a, "qty": float(b), "total": round(float(c), 2)} for a, b, c in top],
    }
