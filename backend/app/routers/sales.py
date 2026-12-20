"""Sales and billing API: create a bill (takes stock out), list, detail, record a payment, void (puts stock back), summary."""
from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import get_current_user, require_membership, require_permission, require_role
from app.models import Membership, Sale, User
from app.services import sales_service as svc

router = APIRouter(prefix="/v1/businesses/{business_id}/sales", tags=["sales"])


class SaleLineIn(BaseModel):
    item_id: uuid.UUID
    qty: Decimal = Field(gt=0, max_digits=12, decimal_places=3)
    rate: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    tax_percent: Decimal | None = Field(default=None, ge=0, le=100)


class SaleCreateIn(BaseModel):
    lines: list[SaleLineIn] = Field(min_length=1, max_length=svc.MAX_LINES)
    customer_name: str | None = Field(default=None, max_length=200)
    customer_phone: str | None = Field(default=None, max_length=32)
    discount: Decimal = Field(default=Decimal("0"), ge=0)
    paid_amount: Decimal = Field(default=Decimal("0"), ge=0)
    payment_mode: str | None = Field(default=None, max_length=24)
    sale_date: date | None = None
    notes: str | None = Field(default=None, max_length=500)
    idempotency_key: str | None = Field(default=None, max_length=120)


class PaymentIn(BaseModel):
    amount: Decimal = Field(gt=0)
    mode: str | None = Field(default=None, max_length=24)


class VoidIn(BaseModel):
    reason: str = Field(min_length=1, max_length=255)


def sale_out(s: Sale) -> dict[str, Any]:
    return {
        "id": str(s.id), "bill_number": s.bill_number, "sale_date": s.sale_date.isoformat(),
        "customer_name": s.customer_name, "status": s.status,
        "subtotal": str(s.subtotal), "discount": str(s.discount), "tax_total": str(s.tax_total), "total": str(s.total),
        "paid_amount": str(s.paid_amount), "balance": str(s.total - s.paid_amount), "payment_mode": s.payment_mode,
        "notes": s.notes, "created_at": s.created_at.isoformat() if s.created_at else None,
        "void_reason": s.void_reason, "voided_at": s.voided_at.isoformat() if s.voided_at else None,
        "lines": [
            {"id": str(l.id), "item_id": str(l.item_id) if l.item_id else None, "item_name": l.item_name, "unit": l.unit,
             "qty": str(l.qty), "rate": str(l.rate), "tax_percent": str(l.tax_percent), "line_total": str(l.line_total)}
            for l in s.lines
        ],
        "payments": [{"id": str(p.id), "amount": str(p.amount), "mode": p.mode, "paid_at": p.paid_at.isoformat()} for p in s.payments],
    }


def _fail(e: svc.SaleError) -> HTTPException:
    return HTTPException(e.status, detail={"code": e.code, "message": e.message})


@router.post("", status_code=201)
async def create_sale(
    business_id: uuid.UUID, body: SaleCreateIn,
    db: Annotated[AsyncSession, Depends(get_db)], user: Annotated[User, Depends(get_current_user)],
    _m: Annotated[Membership, Depends(require_permission("stock_edit"))],
):
    try:
        sale = await svc.create_sale(db, business_id=business_id, user=user, data=body.model_dump(mode="python"))
    except svc.SaleError as e:
        raise _fail(e) from e
    return sale_out(sale)


@router.get("")
async def list_sales(
    business_id: uuid.UUID, db: Annotated[AsyncSession, Depends(get_db)],
    _m: Annotated[Membership, Depends(require_membership)],
    date_from: date | None = None, date_to: date | None = None, q: str | None = Query(default=None, max_length=80),
    limit: int = Query(default=50, ge=1, le=200), offset: int = Query(default=0, ge=0),
):
    return [sale_out(s) for s in await svc.list_sales(db, business_id, d_from=date_from, d_to=date_to, q=q, limit=limit, offset=offset)]


@router.get("/summary")
async def summary(
    business_id: uuid.UUID, db: Annotated[AsyncSession, Depends(get_db)],
    _m: Annotated[Membership, Depends(require_role("owner", "admin", "manager"))],
    date_from: date, date_to: date,
):
    if date_to < date_from:
        raise HTTPException(422, "date_to is before date_from")
    return await svc.sales_totals(db, business_id, date_from, date_to)


@router.get("/{sale_id}")
async def get_sale(
    business_id: uuid.UUID, sale_id: uuid.UUID, db: Annotated[AsyncSession, Depends(get_db)],
    _m: Annotated[Membership, Depends(require_membership)],
):
    s = await svc.get_sale(db, business_id, sale_id)
    if s is None:
        raise HTTPException(404, "Bill not found")
    return sale_out(s)


@router.post("/{sale_id}/payments")
async def add_payment(
    business_id: uuid.UUID, sale_id: uuid.UUID, body: PaymentIn,
    db: Annotated[AsyncSession, Depends(get_db)], user: Annotated[User, Depends(get_current_user)],
    _m: Annotated[Membership, Depends(require_permission("stock_edit"))],
):
    try:
        return sale_out(await svc.add_payment(db, business_id=business_id, user=user, sale_id=sale_id, amount=body.amount, mode=body.mode))
    except svc.SaleError as e:
        raise _fail(e) from e


@router.post("/{sale_id}/void")
async def void(
    business_id: uuid.UUID, sale_id: uuid.UUID, body: VoidIn,
    db: Annotated[AsyncSession, Depends(get_db)], user: Annotated[User, Depends(get_current_user)],
    _m: Annotated[Membership, Depends(require_role("owner", "admin", "manager"))],
):
    try:
        return sale_out(await svc.void_sale(db, business_id=business_id, user=user, sale_id=sale_id, reason=body.reason))
    except svc.SaleError as e:
        raise _fail(e) from e
