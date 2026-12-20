"""Daily / weekly / monthly business reports.

Numbers come from the database only. The model never computes or invents a figure: it receives
the finished facts and writes the wording (headline, summary, suggested actions). With no AI key,
or when every provider fails, the same facts are rendered by a plain template, so a report always works.
"""

from __future__ import annotations

import json
import logging
import uuid
from datetime import date, timedelta
from typing import Any

from sqlalchemy import and_, desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Membership, TradePurchase, TradePurchaseLine
from app.models.contacts import Supplier
from app.services import trade_query as tq

logger = logging.getLogger(__name__)

PERIODS = ("day", "week", "month")


def period_range(period: str, today: date) -> tuple[date, date, str]:
    """(from, to, label) for the last COMPLETE day / Mon-Sun week / calendar month before `today`."""
    if period == "day":
        d = today - timedelta(days=1)
        return d, d, d.strftime("%d %b %Y")
    if period == "week":
        mon = today - timedelta(days=today.weekday())
        start, end = mon - timedelta(days=7), mon - timedelta(days=1)
        return start, end, f"{start.strftime('%d %b')} to {end.strftime('%d %b %Y')}"
    if period == "month":
        first = today.replace(day=1)
        end = first - timedelta(days=1)
        return end.replace(day=1), end, end.strftime("%B %Y")
    raise ValueError("period")


def previous_range(period: str, d_from: date, d_to: date) -> tuple[date, date]:
    if period == "month":
        end = d_from - timedelta(days=1)
        return end.replace(day=1), end
    span = (d_to - d_from).days + 1
    return d_from - timedelta(days=span), d_from - timedelta(days=1)


async def _totals(db: AsyncSession, business_id: uuid.UUID, d_from: date, d_to: date) -> dict[str, float]:
    amt = tq.trade_line_amount_expr()
    row = (
        await db.execute(
            select(
                func.count(func.distinct(TradePurchase.id)).label("deals"),
                func.coalesce(func.sum(amt), 0.0).label("total"),
            )
            .select_from(TradePurchaseLine)
            .join(TradePurchase, TradePurchase.id == TradePurchaseLine.trade_purchase_id)
            .where(
                and_(
                    TradePurchase.business_id == business_id,
                    tq.trade_purchase_status_in_reports(),
                    TradePurchase.purchase_date >= d_from,
                    TradePurchase.purchase_date <= d_to,
                )
            )
        )
    ).mappings().one()
    return {"deals": int(row["deals"] or 0), "total": float(row["total"] or 0)}


async def _top(db: AsyncSession, business_id: uuid.UUID, d_from: date, d_to: date, *, by: str, n: int = 5):
    amt = tq.trade_line_amount_expr()
    label = TradePurchaseLine.item_name if by == "item" else Supplier.name
    q = (
        select(label.label("name"), func.coalesce(func.sum(amt), 0.0).label("total"))
        .select_from(TradePurchaseLine)
        .join(TradePurchase, TradePurchase.id == TradePurchaseLine.trade_purchase_id)
    )
    if by == "supplier":
        q = q.join(Supplier, Supplier.id == TradePurchase.supplier_id)
    q = (
        q.where(
            and_(
                TradePurchase.business_id == business_id,
                tq.trade_purchase_status_in_reports(),
                TradePurchase.purchase_date >= d_from,
                TradePurchase.purchase_date <= d_to,
            )
        )
        .group_by(label)
        .order_by(desc("total"))
        .limit(n)
    )
    return [{"name": str(r.name), "total": round(float(r.total or 0), 2)} for r in (await db.execute(q)).all()]


async def _low_stock(db: AsyncSession, business_id: uuid.UUID, membership: Membership | None) -> dict[str, Any]:
    """Items under their reorder level, via the same query the Low stock screen uses."""
    if membership is None:
        return {"count": 0, "items": []}
    try:
        from app.routers.stock import _fetch_low_stock_candidates

        _, merged = await _fetch_low_stock_candidates(
            business_id=business_id,
            db=db,
            membership=membership,
            q="",
            category="",
            subcategory="",
            status="shortage",  # type: ignore[arg-type]
            period_start=None,
            period_end=None,
            fetch_per_page=120,
            max_pages=6,
        )
        names = [str(getattr(it, "name", "") or "") for it in merged.values()]
        return {"count": len(names), "items": [n for n in names if n][:8]}
    except Exception as e:  # noqa: BLE001 - a stock hiccup must not sink the report
        logger.warning("ai_report low-stock lookup failed: %s", e)
        return {"count": 0, "items": [], "unavailable": True}


async def collect_facts(
    db: AsyncSession, business_id: uuid.UUID, period: str, today: date, membership: Membership | None
) -> dict[str, Any]:
    from app.services import trade_purchase_service as tps
    from app.services.sales_service import sales_totals

    d_from, d_to, label = period_range(period, today)
    p_from, p_to = previous_range(period, d_from, d_to)
    cur = await _totals(db, business_id, d_from, d_to)
    prev = await _totals(db, business_id, p_from, p_to)
    change = None if prev["total"] <= 0 else round((cur["total"] - prev["total"]) / prev["total"] * 100, 1)
    pipeline = await tps.get_trade_purchase_delivery_pipeline(db, business_id)
    return {
        "period": period,
        "label": label,
        "date_from": d_from.isoformat(),
        "date_to": d_to.isoformat(),
        "purchases": {**cur, "total": round(cur["total"], 2)},
        "previous": {**prev, "total": round(prev["total"], 2)},
        "change_percent": change,
        "top_items": await _top(db, business_id, d_from, d_to, by="item"),
        "top_suppliers": await _top(db, business_id, d_from, d_to, by="supplier"),
        "pending_deliveries": int(getattr(pipeline, "pending", 0) or 0),
        "sales": await sales_totals(db, business_id, d_from, d_to),
        "sales_previous": await sales_totals(db, business_id, p_from, p_to),
        "low_stock": await _low_stock(db, business_id, membership),
    }


def _inr(v: float) -> str:
    return f"₹{v:,.0f}"


def template_report(f: dict[str, Any]) -> dict[str, Any]:
    """Deterministic wording of the facts: the fallback and the baseline the model must match."""
    p, label = f["purchases"], f["label"]
    when = {"day": "Yesterday", "week": "Last week", "month": "Last month"}[f["period"]]
    if p["deals"] == 0:
        sb = (f.get("sales") or {}).get("bills", 0)
        headline = f"{when} ({label}): no purchases recorded" if not sb else f"{when} ({label}): {sb} sales bill{'s' if sb != 1 else ''}, no purchases"
    else:
        headline = f"{when} ({label}): {p['deals']} purchase{'s' if p['deals'] != 1 else ''}, {_inr(p['total'])}"
    parts: list[str] = []
    if f["change_percent"] is not None and p["deals"]:
        d = f["change_percent"]
        parts.append(f"That is {abs(d):g}% {'more' if d >= 0 else 'less'} than the period before ({_inr(f['previous']['total'])}).")
    if f["top_items"]:
        parts.append("Biggest items: " + ", ".join(f"{t['name']} ({_inr(t['total'])})" for t in f["top_items"][:3]) + ".")
    if f["top_suppliers"]:
        parts.append("Biggest suppliers: " + ", ".join(f"{t['name']} ({_inr(t['total'])})" for t in f["top_suppliers"][:3]) + ".")
    sl = f.get("sales") or {}
    if sl.get("bills"):
        sp = f"Sales: {sl['bills']} bill{'s' if sl['bills'] != 1 else ''}, {_inr(sl['total'])}"
        if sl.get("profit"):
            sp += f", estimated profit {_inr(sl['profit'])}"
        parts.append(sp + ".")
        if sl.get("due"):
            parts.append(f"{_inr(sl['due'])} is still to be collected from customers.")
        if sl.get("top_items"):
            parts.append("Best sellers: " + ", ".join(f"{t['name']} ({_inr(t['total'])})" for t in sl["top_items"][:3]) + ".")
    if f["pending_deliveries"]:
        parts.append(f"{f['pending_deliveries']} deliver{'ies are' if f['pending_deliveries'] != 1 else 'y is'} still pending.")
    ls = f["low_stock"]
    if ls["count"]:
        parts.append(f"{ls['count']} item{'s are' if ls['count'] != 1 else ' is'} low on stock: " + ", ".join(ls["items"][:5]) + ".")
    actions: list[str] = []
    if ls["count"]:
        actions.append(f"Reorder the {min(ls['count'], 5)} lowest items before they run out.")
    if (f.get("sales") or {}).get("due"):
        actions.append("Collect the pending customer balances.")
    if f["pending_deliveries"]:
        actions.append("Follow up on pending deliveries with the suppliers.")
    return {"headline": headline, "summary": " ".join(parts) or "Nothing to report for this period.", "actions": actions}


def _numbers_in(text: str) -> set[str]:
    import re

    return {m.replace(",", "") for m in re.findall(r"\d[\d,]*\.?\d*", text)}


def _allowed_numbers(obj: Any, out: set[str] | None = None) -> set[str]:
    out = out if out is not None else set()
    if isinstance(obj, dict):
        for v in obj.values():
            _allowed_numbers(v, out)
    elif isinstance(obj, list):
        for v in obj:
            _allowed_numbers(v, out)
    elif isinstance(obj, (int, float)) and not isinstance(obj, bool):
        out.add(f"{obj:g}")
        out.add(str(int(round(obj))))
        out.add(f"{obj:.2f}".rstrip("0").rstrip("."))
    elif isinstance(obj, str):
        out |= _numbers_in(obj)
    return out


def numbers_are_grounded(text: str, facts: dict[str, Any]) -> bool:
    """Every number the model wrote must appear in the facts (rounded forms allowed)."""
    allowed = _allowed_numbers(facts)
    for n in _numbers_in(text):
        try:
            v = float(n)
        except ValueError:
            continue
        if n in allowed or f"{v:g}" in allowed or str(int(round(v))) in allowed:
            continue
        return False
    return True


async def write_report(
    db: AsyncSession, business_id: uuid.UUID, facts: dict[str, Any]
) -> tuple[dict[str, Any], bool]:
    """(report, ai_written). Falls back to the template when AI is off, fails, or invents numbers."""
    base = template_report(facts)
    from app.config import get_settings

    settings = get_settings()
    if not settings.enable_ai:
        return base, False
    prompt = (
        "You write a short business report for the owner of an Indian wholesale grocery warehouse. "
        "Use ONLY the facts below. Never add, calculate or round any number: copy numbers exactly as given. "
        "Money is in rupees: write amounts with the ₹ sign. Plain, friendly English, no jargon. "
        "`purchases` is stock the warehouse bought from suppliers; `sales` is bills to customers (say sales, sold, collected, to collect). Never mix the two up. "
        "The report covers a finished period named by `label`: say 'yesterday', 'last week' or 'last month' (or the label), never 'this week'. "
        'Return JSON: {"headline": one line under 90 characters, "summary": 2 to 4 short sentences, '
        '"actions": up to 3 short, concrete next steps}. If the facts show nothing happened, say so.\n\n'
        f"Facts:\n{json.dumps(facts, ensure_ascii=False)}"
    )
    try:
        from app.services.llm_failover import extract_json_with_failover

        data, _meta = await extract_json_with_failover(
            prompt, settings=settings, db=db, business_id=business_id, feature="ai_report", endpoint=f"ai_reports.{facts['period']}"
        )
    except Exception as e:  # noqa: BLE001
        logger.warning("ai_report model call failed: %s", type(e).__name__)
        return base, False
    if not isinstance(data, dict):
        return base, False
    headline = str(data.get("headline") or "").strip()
    summary = str(data.get("summary") or "").strip()
    actions = [str(a).strip() for a in (data.get("actions") or []) if str(a).strip()][:3]
    if not headline or not summary or not numbers_are_grounded(" ".join([headline, summary, *actions]), facts):
        logger.info("ai_report rejected model output (missing or ungrounded numbers); using template")
        return base, False
    return {"headline": headline[:160], "summary": summary[:900], "actions": actions}, True


async def build_report(
    db: AsyncSession, business_id: uuid.UUID, period: str, today: date, membership: Membership | None
) -> dict[str, Any]:
    facts = await collect_facts(db, business_id, period, today, membership)
    text, ai = await write_report(db, business_id, facts)
    return {**text, "ai_written": ai, "facts": facts}
