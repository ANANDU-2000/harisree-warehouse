"""The assistant's answers as ready-made report blocks.

The model only picks the topic, the period and a name. Every figure, comparison and sentence below is made here from
the same queries the app's own pages use, so the screen, the voice and the Reports page cannot disagree and no second
AI call is needed. Money is left out completely for anyone who may not see it.
"""

from __future__ import annotations

import re
import uuid
from datetime import date, timedelta
from typing import Any

from sqlalchemy import and_, func, select

from app.models import Broker, CatalogItem, Supplier, TradePurchase, TradePurchaseLine
from app.services import agent_actions as A
from app.services import trade_query as tq
from app.services.business_time import business_today
from app.services.staff_view import should_redact_financials
from app.services.stock_in_hand import in_hand_map
from app.services.tool_registry import ToolContext, ToolError

TOPICS = ("purchases", "item", "sellers", "suppliers", "brokers", "stock", "low_stock", "sold", "not_checked", "deliveries", "prices", "staff", "alerts", "status", "lists", "bill", "supplier", "broker", "payments", "history", "moving", "category", "how_to")
MONEY_TOPICS = frozenset({"purchases", "suppliers", "brokers", "prices", "payments"})
# Answers about some days, with the days they show when none are said. The screen offers other dates for these.
DATED = {"purchases": "month", "suppliers": "month", "brokers": "month", "sold": "today", "not_checked": "today", "staff": "today", "alerts": "week", "status": "today"}
PERIODS = ("today", "yesterday", "week", "last_week", "month", "last_month", "year")
MAX_ROWS = 8
_PLURAL = {"bag": "bags", "box": "boxes", "tin": "tins", "piece": "pieces"}
_ML_PERIOD = {
    "today": "ഇന്ന്", "yesterday": "ഇന്നലെ", "week": "ഈ ആഴ്ച", "last_week": "കഴിഞ്ഞ ആഴ്ച",
    "month": "ഈ മാസം", "last_month": "കഴിഞ്ഞ മാസം", "year": "ഈ വർഷം", "custom": "ഈ ദിവസങ്ങളിൽ",
}
_EN_PERIOD = {
    "today": "Today", "yesterday": "Yesterday", "week": "This week", "last_week": "Last week",
    "month": "This month", "last_month": "Last month", "year": "This year", "custom": "In this period",
}


def num(v: Any) -> str:
    """12, 12.5 or 1,20,000: Indian grouping, no needless decimals."""
    f = round(float(v or 0), 2)
    sign, f = ("-" if f < 0 else ""), abs(f)
    whole, frac = f"{f:.2f}".split(".")
    head, tail = whole[:-3], whole[-3:]
    while head:
        tail, head = f"{head[-2:]},{tail}", head[:-2]
    frac = frac.rstrip("0")
    return f"{sign}{tail}{'.' + frac if frac else ''}"


def rate(v: Any) -> str:
    """A price: paise as two digits when there are any."""
    t = num(v)
    return t + "0" if re.search(r"\.\d$", t) else t


def inr(v: Any) -> str:
    return "₹" + num(round(float(v or 0)))


def unit_word(unit: Any, qty: float) -> str:
    u = str(unit or "").strip().lower()
    return u if qty == 1 else _PLURAL.get(u, u)


def amount(qty: Any, unit: Any) -> str:
    q = float(qty or 0)
    return f"{num(q)} {unit_word(unit, q)}".strip()


def _bid(ctx: ToolContext) -> uuid.UUID:
    return uuid.UUID(ctx.business_id)


def _d(s: Any) -> date | None:
    if not s:
        return None
    try:
        return date.fromisoformat(str(s))
    except ValueError as e:
        raise ToolError("bad_argument", "date") from e


def _month_back(d: date) -> date:
    first = d.replace(day=1) - timedelta(days=1)
    return first.replace(day=min(d.day, first.day))


def resolve_period(args: dict[str, Any], today: date, default: str = "month") -> tuple[str, date, date, date, date]:
    """(key, from, to, previous from, previous to). A running month is compared with the same days of the month before."""
    a, b = _d(args.get("date_from")), _d(args.get("date_to"))
    if a or b:
        a, b = a or b, b or today
        if b < a or (b - a).days > 366:
            raise ToolError("bad_argument", "date range")
        n = (b - a).days + 1
        return "custom", a, b, a - timedelta(days=n), a - timedelta(days=1)
    key = str(args.get("period") or default).strip().lower().replace(" ", "_")
    if key not in PERIODS:
        key = default
    mon = today - timedelta(days=today.weekday())
    first = today.replace(day=1)
    if key == "today":
        a = b = today
    elif key == "yesterday":
        a = b = today - timedelta(days=1)
    elif key == "week":
        return key, mon, today, mon - timedelta(days=7), today - timedelta(days=7)
    elif key == "last_week":
        a, b = mon - timedelta(days=7), mon - timedelta(days=1)
    elif key == "last_month":
        b = first - timedelta(days=1)
        a = b.replace(day=1)
        return key, a, b, (a - timedelta(days=1)).replace(day=1), a - timedelta(days=1)
    elif key == "year":
        a = today.replace(month=1, day=1)
        back = today.replace(year=today.year - 1, day=min(today.day, 28))
        return key, a, today, a.replace(year=a.year - 1), back
    else:
        return "month", first, today, _month_back(first), _month_back(today)
    n = (b - a).days + 1
    return key, a, b, a - timedelta(days=n), a - timedelta(days=1)


def _span(a: date, b: date) -> str:
    return a.strftime("%d %b %Y") if a == b else f"{a.strftime('%d %b')} to {b.strftime('%d %b %Y')}"


def _change(cur: float, prev: float) -> float | None:
    return None if prev <= 0 else round((cur - prev) / prev * 100, 1)


def _where(ctx: ToolContext, a: date, b: date, *extra: Any):
    return and_(
        TradePurchase.business_id == _bid(ctx), tq.trade_purchase_status_in_reports(),
        TradePurchase.purchase_date >= a, TradePurchase.purchase_date <= b, *extra,
    )


def _lines(*cols: Any):
    return select(*cols).select_from(TradePurchaseLine).join(TradePurchase, TradePurchase.id == TradePurchaseLine.trade_purchase_id)


async def _totals(ctx: ToolContext, a: date, b: date, *extra: Any) -> tuple[int, float]:
    q = _lines(func.count(func.distinct(TradePurchase.id)), func.coalesce(func.sum(tq.trade_line_amount_expr()), 0)).where(_where(ctx, a, b, *extra))
    n, total = (await ctx.db.execute(q)).one()
    return int(n or 0), round(float(total or 0), 2)


async def _by_day(ctx: ToolContext, a: date, b: date, *extra: Any) -> list[dict[str, Any]]:
    """Spend per day, or per month when the period is long. Days without a purchase show as zero."""
    q = _lines(TradePurchase.purchase_date, func.sum(tq.trade_line_amount_expr())).where(_where(ctx, a, b, *extra)).group_by(TradePurchase.purchase_date)
    got = {r[0]: float(r[1] or 0) for r in (await ctx.db.execute(q)).all()}
    if (b - a).days > 62:
        months: dict[date, float] = {}
        cur = a.replace(day=1)
        while cur <= b:
            months[cur] = 0.0
            cur = (cur + timedelta(days=32)).replace(day=1)
        for d, v in got.items():
            months[d.replace(day=1)] += v
        return [{"label": d.strftime("%b %y"), "value": round(v, 2)} for d, v in months.items()]
    return [{"label": (a + timedelta(days=i)).strftime("%d %b"), "value": round(got.get(a + timedelta(days=i), 0), 2)} for i in range((b - a).days + 1)]


async def _top_by(ctx: ToolContext, a: date, b: date, by: str, *extra: Any, limit: int = 6) -> list[dict[str, Any]]:
    total = func.coalesce(func.sum(tq.trade_line_amount_expr()), 0)
    if by == "item":
        q = _lines(TradePurchaseLine.catalog_item_id, func.max(TradePurchaseLine.item_name), total, func.count(func.distinct(TradePurchase.id)))
        group, to = TradePurchaseLine.catalog_item_id, "/catalog/item/"
    elif by == "broker":
        q = _lines(Broker.id, func.max(Broker.name), total, func.count(func.distinct(TradePurchase.id))).join(Broker, Broker.id == TradePurchase.broker_id)
        group, to = Broker.id, None
    else:
        q = _lines(Supplier.id, func.max(Supplier.name), total, func.count(func.distinct(TradePurchase.id))).join(Supplier, Supplier.id == TradePurchase.supplier_id)
        group, to = Supplier.id, None
    q = q.where(_where(ctx, a, b, *extra)).group_by(group).order_by(total.desc()).limit(limit)
    return [
        {"id": str(i) if i else None, "label": str(n), "value": round(float(v or 0), 2), "deals": int(c or 0), **({"to": f"{to}{i}"} if to and i else {})}
        for i, n, v, c in (await ctx.db.execute(q)).all()
    ]


def _metric(label: str, value: float, kind: str = "count", **kw: Any) -> dict[str, Any]:
    return {"label": label, "value": value, "kind": kind, **{k: v for k, v in kw.items() if v is not None}}


def _more_less(change: float | None, prev: float) -> tuple[str, str]:
    if change is None:
        return "", ""
    if abs(change) < 1:
        return f" About the same as before ({inr(prev)}).", f" മുമ്പത്തേതിന് ഏകദേശം തുല്യം ({inr(prev)})."
    p = num(abs(change))
    return (
        f" That is {p}% {'more' if change > 0 else 'less'} than before ({inr(prev)}).",
        f" മുമ്പത്തേക്കാൾ {p}% {'കൂടുതൽ' if change > 0 else 'കുറവ്'} ({inr(prev)}).",
    )


async def _bills(ctx: ToolContext, a: date, b: date, today: date, *extra: Any) -> list[dict[str, Any]]:
    """The newest bills of the period, each with its own total."""
    total = func.coalesce(func.sum(tq.trade_line_amount_expr()), 0)
    q = (
        _lines(TradePurchase.id, TradePurchase.human_id, TradePurchase.purchase_date, func.max(Supplier.name), func.max(TradePurchaseLine.item_name), func.count(TradePurchaseLine.id), total)
        .join(Supplier, Supplier.id == TradePurchase.supplier_id).where(_where(ctx, a, b, *extra))
        .group_by(TradePurchase.id, TradePurchase.human_id, TradePurchase.purchase_date, TradePurchase.created_at).order_by(TradePurchase.purchase_date.desc(), TradePurchase.created_at.desc()).limit(MAX_ROWS)
    )
    out = []
    for pid, bill, d, sup, item, n, v in (await ctx.db.execute(q)).all():
        when = "Today" if d == today else "Yesterday" if d == today - timedelta(days=1) else d.strftime("%d %b")
        out.append({"id": str(pid), "title": sup, "sub": f"{when} · {item if n == 1 else f'{n} items'} · {bill}", "value": round(float(v or 0), 2), "kind": "money", "to": f"/purchase/detail/{pid}"})
    return out


async def _purchases(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    key, a, b, pa, pb = resolve_period(args, today)
    extra: list[Any] = []
    who = ""
    if args.get("name"):
        sup = await A.resolve_supplier(ctx, str(args["name"]))
        extra, who = [TradePurchase.supplier_id == sup.id], sup.name
    deals, total = await _totals(ctx, a, b, *extra)
    p_deals, prev = await _totals(ctx, pa, pb, *extra)
    change = _change(total, prev)
    items = await _top_by(ctx, a, b, "item", *extra)
    sups = [] if who else await _top_by(ctx, a, b, "supplier", limit=5)
    bills = await _bills(ctx, a, b, today, *extra)
    e_when, m_when = _EN_PERIOD[key], _ML_PERIOD[key]
    if not deals:
        en, ml = f"{e_when}: no purchases{f' from {who}' if who else ''}.", f"{m_when} {f'{who} നിന്ന് ' if who else ''}പർച്ചേസ് ഒന്നും ഇല്ല."
    else:
        e2, m2 = _more_less(change, prev)
        en = f"{e_when} you bought for {inr(total)}{f' from {who}' if who else ''} in {deals} {'purchase' if deals == 1 else 'purchases'}.{e2}"
        ml = f"{m_when} {f'{who} നിന്ന് ' if who else ''}{deals} പർച്ചേസിൽ {inr(total)} രൂപയ്ക്ക് വാങ്ങി.{m2}".replace("₹", "")
        if items:
            share = round(items[0]["value"] / total * 100) if total else 0
            en += f" Biggest: {items[0]['label']}, {share}% of it."
            ml += f" ഏറ്റവും കൂടുതൽ {items[0]['label']}, {share}%."
    return {
        "title": f"Purchases from {who}" if who else "Purchases", "period": _span(a, b), "say": {"en": en, "ml": ml},
        "metrics": [
            _metric("Total", total, "money", change=change, was=prev if prev else None),
            _metric("Purchases", deals, change=_change(deals, p_deals)),
            _metric("Average bill", round(total / deals, 2) if deals else 0, "money"),
        ],
        "trend": {"title": "Spend over time", "kind": "money", "points": await _by_day(ctx, a, b, *extra)} if deals and a != b else None,
        "bars": {"title": "Biggest items", "tab": "Items", "kind": "money", "total": total, "items": items} if items else None,
        "rows": [{"id": s["id"], "title": s["label"], "sub": f"{s['deals']} {'purchase' if s['deals'] == 1 else 'purchases'}", "value": s["value"], "kind": "money"} for s in sups],
        "rows_title": "Suppliers" if sups else None,
        "bills": bills or None, "bills_more": max(0, deals - len(bills)), "open": "bills" if args.get("show") == "bills" else None,
        "action": {"label": "Open full report", "to": f"/reports?from={a.isoformat()}&to={b.isoformat()}"},
    }


async def _active(ctx: ToolContext, a: date, b: date, by: str) -> int:
    """How many different suppliers or brokers had a bill in these days."""
    col = TradePurchase.supplier_id if by == "supplier" else TradePurchase.broker_id
    return int((await ctx.db.execute(_lines(func.count(func.distinct(col))).where(_where(ctx, a, b)))).scalar_one())


async def _lists(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    """How many of each there are in the shop. No money, so everyone may ask."""
    from app.models import CategoryType, ItemCategory

    async def n(M: Any, *where: Any) -> int:
        return int((await ctx.db.execute(select(func.count()).select_from(M).where(M.business_id == _bid(ctx), *where))).scalar_one())

    subs = int((await ctx.db.execute(select(func.count()).select_from(CategoryType).join(ItemCategory, ItemCategory.id == CategoryType.category_id).where(ItemCategory.business_id == _bid(ctx)))).scalar_one())
    got = [("Items", await n(CatalogItem, CatalogItem.deleted_at.is_(None))), ("Suppliers", await n(Supplier)), ("Brokers", await n(Broker)), ("Categories", await n(ItemCategory)), ("Subcategories", subs)]
    def _one(k: str) -> str:
        return {"Categories": "category", "Subcategories": "subcategory"}.get(k, k.lower().rstrip("s"))

    ml = ("ഐറ്റം", "supplier", "broker", "category", "subcategory")
    return {
        "title": "In the shop's lists", "period": "Now", "say": {"en": "The shop has " + ", ".join(f"{v} {_one(k) if v == 1 else k.lower()}" for k, v in got) + ".", "ml": "കടയിൽ " + ", ".join(f"{v} {w}" for (_, v), w in zip(got, ml)) + " ഉണ്ട്."},
        "metrics": [_metric(k, v) for k, v in got], "rows": [], "action": {"label": "Open Contacts", "to": "/contacts"},
    }


async def _who(ctx: ToolContext, args: dict[str, Any], today: date, by: str) -> dict[str, Any]:
    key, a, b, pa, pb = resolve_period(args, today)
    deals, total = await _totals(ctx, a, b)
    top = await _top_by(ctx, a, b, by, limit=MAX_ROWS)
    word = "supplier" if by == "supplier" else "broker"
    M: Any = Supplier if by == "supplier" else Broker
    known = int((await ctx.db.execute(select(func.count()).select_from(M).where(M.business_id == _bid(ctx)))).scalar_one())
    have_en, have_ml = f"There are {known} {word}s in the shop." if known != 1 else f"There is 1 {word} in the shop.", f"കടയിൽ {known} {word} ഉണ്ട്."
    if not top:
        en, ml = f"{_EN_PERIOD[key]}: no purchases through a {word}.", f"{_ML_PERIOD[key]} {'സപ്ലയർ' if by == 'supplier' else 'ബ്രോക്കർ'} വഴി പർച്ചേസ് ഇല്ല."
    else:
        share = round(top[0]["value"] / total * 100) if total else 0
        en = f"{_EN_PERIOD[key]} the biggest {word} is {top[0]['label']}: {inr(top[0]['value'])}, {share}% of all purchases."
        ml = f"{_ML_PERIOD[key]} ഏറ്റവും കൂടുതൽ {top[0]['label']} വഴിയാണ്: {num(round(top[0]['value']))} രൂപ, മൊത്തത്തിന്റെ {share}%."
    active = await _active(ctx, a, b, by)
    return {
        "title": f"{word.title()}s", "period": _span(a, b), "say": {"en": f"{have_en} {en}", "ml": f"{have_ml} {ml}"},
        "metrics": [_metric(f"{word.title()}s", known), _metric("With bills", active), _metric("Purchases", deals), _metric("Total", total, "money")],
        "bars": {"title": f"Spend by {word}", "tab": f"{word.title()}s", "kind": "money", "total": total, "items": top} if top else None,
        "rows": [], "action": {"label": "Open full report", "to": f"/reports?tab={'suppliers' if by == 'supplier' else 'overview'}&from={a.isoformat()}&to={b.isoformat()}"},
    }


async def _low(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    snap = await A.low_stock_snapshot(ctx.db, _bid(ctx), limit=MAX_ROWS)
    rows = []
    for i in snap["items"]:
        need = max(0.0, i["reorder_level"] - i["current_stock"])
        rows.append({
            "id": i["id"], "title": i["name"], "sub": f"Order {amount(need, i['unit'])} or more" if need else "At its reorder level",
            "value": i["current_stock"], "unit": unit_word(i["unit"], i["current_stock"]), "kind": "qty", "max": i["reorder_level"],
            "tone": "bad" if i["out"] else "warn", "status": "Out" if i["out"] else "Low", "to": f"/catalog/item/{i['id']}",
        })
    n, out = snap["count"], snap["out_of_stock"]
    if not n:
        en, ml = "Nothing is low. Every item is above its reorder level.", "ഒന്നും കുറവില്ല. എല്ലാ ഐറ്റവും ആവശ്യത്തിന് ഉണ്ട്."
    else:
        w = snap["items"][0]
        need = amount(max(0.0, w["reorder_level"] - w["current_stock"]), w["unit"])
        en = f"{n} {'item is' if n == 1 else 'items are'} low{f', {out} completely out' if out else ''}. Most urgent: {w['name']}, {amount(max(0, w['current_stock']), w['unit'])} left. Order {need}."
        ml = f"{n} ഐറ്റം കുറവാണ്{f', അതിൽ {out} എണ്ണം തീർന്നു' if out else ''}. ആദ്യം വേണ്ടത് {w['name']}. ബാക്കി {amount(max(0, w['current_stock']), w['unit'])} മാത്രം. {need} ഓർഡർ ചെയ്യണം."
    return {
        "title": "Low stock", "period": None, "say": {"en": en, "ml": ml},
        "metrics": [_metric("Low", n - out, tone="warn" if n - out else "good"), _metric("Out", out, tone="bad" if out else "good")],
        "rows": rows, "rows_title": "Order first" if rows else None, "more": max(0, n - len(rows)),
        "action": {"label": "Order these items", "to": "/purchase/new?items=" + ",".join(r["id"] for r in rows)} if rows and _may_buy(ctx) else {"label": "Open Stock", "to": "/stock"},
    }


def _may_buy(ctx: ToolContext) -> bool:
    return ctx.role == "owner" or bool(ctx.permissions.get("purchase_create"))


async def _stock(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    from app.services.stock_inventory import compute_stock_weight

    w = await compute_stock_weight(ctx.db, _bid(ctx))
    snap = await A.low_stock_snapshot(ctx.db, _bid(ctx), limit=5)
    parts = [("Bags", "bags"), ("Boxes", "boxes"), ("Tins", "tins"), ("Kg", "kg")]
    have = [(lab, float(w.get(f"physical_{k}") or 0), float(w.get(f"system_{k}") or 0)) for lab, k in parts]
    shown = [h for h in have if h[1] or h[2]] or have[:1]
    said = ", ".join(f"{num(p)} {lab.lower()}" for lab, p, _ in shown)
    en = f"The warehouse has {said}." + (f" {snap['count']} {'item is' if snap['count'] == 1 else 'items are'} low." if snap["count"] else " Nothing is low.")
    ml = f"വെയർഹൗസിൽ {said} ഉണ്ട്." + (f" {snap['count']} ഐറ്റം കുറവാണ്." if snap["count"] else " ഒന്നും കുറവില്ല.")
    return {
        "title": "Warehouse stock", "period": "Now", "say": {"en": en, "ml": ml},
        "metrics": [_metric(lab, p, "qty", hint=f"System {num(s)}") for lab, p, s in shown],
        "rows": [
            {"id": i["id"], "title": i["name"], "sub": f"Reorder level {amount(i['reorder_level'], i['unit'])}", "value": i["current_stock"], "unit": unit_word(i["unit"], i["current_stock"]),
             "kind": "qty", "max": i["reorder_level"], "tone": "bad" if i["out"] else "warn", "status": "Out" if i["out"] else "Low", "to": f"/catalog/item/{i['id']}"}
            for i in snap["items"]
        ],
        "rows_title": "Needs attention" if snap["items"] else None, "more": max(0, snap["count"] - len(snap["items"])),
        "action": {"label": "Open Stock", "to": "/stock"},
    }


async def _counts(ctx: ToolContext, a: date, b: date) -> dict[str, Any]:
    from app.routers.stock.stock_adjustments import physical_counts_summary

    return await physical_counts_summary(_bid(ctx), ctx.db, ctx.membership, date_from=a, date_to=b)


async def _sold(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    key, a, b, _, _ = resolve_period(args, today, "today")
    s = await _counts(ctx, a, b)
    sold = sorted((r for r in s["items"] if r["sold"] > 0), key=lambda r: -r["sold"])
    extra = [r for r in s["items"] if r["extra"] > 0]
    if not s["items_counted"]:
        en, ml = f"{_EN_PERIOD[key]}: nothing was counted yet, so sold or missing stock is not known.", f"{_ML_PERIOD[key]} ഒന്നും എണ്ണിയിട്ടില്ല. അതുകൊണ്ട് എത്ര വിറ്റു എന്ന് പറയാൻ പറ്റില്ല."
    elif not sold:
        en, ml = f"{_EN_PERIOD[key]}: {s['items_counted']} counted, nothing sold or missing.", f"{_ML_PERIOD[key]} {s['items_counted']} ഐറ്റം എണ്ണി. ഒന്നും കുറഞ്ഞിട്ടില്ല."
    else:
        t = sold[0]
        en = f"{_EN_PERIOD[key]} {len(sold)} {'item' if len(sold) == 1 else 'items'} went down. Most: {t['name']}, {amount(t['sold'], t['unit'])} sold or missing."
        ml = f"{_ML_PERIOD[key]} {len(sold)} ഐറ്റം കുറഞ്ഞു. കൂടുതൽ {t['name']}, {amount(t['sold'], t['unit'])} വിറ്റു അല്ലെങ്കിൽ കാണാനില്ല."
    return {
        "title": "Sold or missing", "period": _span(a, b), "say": {"en": en, "ml": ml},
        "metrics": [
            _metric("Went down", len(sold)), _metric("Extra found", len(extra), tone="warn" if extra else None),
            _metric("Not checked", s["items_not_counted"], tone="warn" if s["items_not_counted"] else "good"),
        ],
        "rows": [
            {"id": r["item_id"], "title": r["name"], "sub": f"Had {num(r['opening'] + r['received'])}, now {num(r['closing'])}", "value": -r["sold"], "unit": unit_word(r["unit"], r["sold"]),
             "kind": "qty", "tone": "info", "to": f"/catalog/item/{r['item_id']}"}
            for r in sold[:MAX_ROWS]
        ],
        "rows_title": "Went down the most" if sold else None, "more": max(0, len(sold) - MAX_ROWS),
        "action": {"label": "Open stock report", "to": f"/reports?tab=stock&from={a.isoformat()}&to={b.isoformat()}"} if not should_redact_financials(ctx.role) else {"label": "Open Stock", "to": "/stock"},
    }


async def _not_checked(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    key, a, b, _, _ = resolve_period(args, today, "today")
    s = await _counts(ctx, a, b)
    left = s["not_counted"]
    n = len(left)
    en = f"{_EN_PERIOD[key]} {n} {'item is' if n == 1 else 'items are'} not checked yet." if n else f"{_EN_PERIOD[key]} everything was checked."
    ml = f"{_ML_PERIOD[key]} {n} ഐറ്റം ഇനിയും എണ്ണാനുണ്ട്." if n else f"{_ML_PERIOD[key]} എല്ലാം എണ്ണിക്കഴിഞ്ഞു."
    return {
        "title": "Stock check", "period": _span(a, b), "say": {"en": en, "ml": ml},
        "metrics": [_metric("Checked", s["items_counted"], tone="good"), _metric("Not checked", n, tone="warn" if n else "good")],
        "rows": [{"id": r["item_id"], "title": r["name"], "sub": "Not checked", "value": r["in_hand"], "unit": unit_word(r["unit"], r["in_hand"]), "kind": "qty", "to": f"/catalog/item/{r['item_id']}"} for r in left[:MAX_ROWS]],
        "rows_title": "Count these" if left else None, "more": max(0, n - MAX_ROWS), "action": {"label": "Open Stock", "to": "/stock"},
    }


async def waiting_bills(ctx: ToolContext, limit: int = MAX_ROWS) -> tuple[int, list[tuple[TradePurchase, str]]]:
    """Bills whose goods are not in stock yet, oldest first: the same rule as every pending count in the app."""
    from app.services.trade_purchase_service import pending_delivery_filters

    where = (TradePurchase.business_id == _bid(ctx), *pending_delivery_filters())
    n = (await ctx.db.execute(select(func.count()).select_from(TradePurchase).where(*where))).scalar_one()
    q = select(TradePurchase, Supplier.name).join(Supplier, Supplier.id == TradePurchase.supplier_id).where(*where).order_by(TradePurchase.purchase_date, TradePurchase.created_at).limit(limit)
    return int(n), [(p, s) for p, s in (await ctx.db.execute(q)).all()]


_STAGE = {
    "pending": "Ordered", "dispatched": "Sent", "in_transit": "On the way", "arrived": "Arrived, not counted",
    "staff_verifying": "Being counted", "staff_verified": "Counted", "partial": "Part received",
}


async def _deliveries(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    n, bills = await waiting_bills(ctx)
    money = not should_redact_financials(ctx.role)
    rows = []
    for p, sname in bills:
        days = (today - p.purchase_date).days
        row = {
            "id": str(p.id), "title": sname, "sub": f"{p.human_id} · {_STAGE.get(p.delivery_status or 'pending', 'Ordered')}", "value": days, "unit": "day" if days == 1 else "days",
            "kind": "qty", "tone": "bad" if days >= 7 else "warn" if days >= 3 else "info", "status": "Waiting long" if days >= 7 else None, "to": f"/purchase/detail/{p.id}",
        }
        rows.append(row)
    if not n:
        en, ml = "No deliveries are waiting. Everything has been received.", "ഒരു ലോഡും വരാനില്ല. എല്ലാം കിട്ടി."
    else:
        p, sname = bills[0]
        days = (today - p.purchase_date).days
        ago = "ordered today" if days <= 0 else f"ordered {days} {'day' if days == 1 else 'days'} ago"
        en = f"{n} {'delivery is' if n == 1 else 'deliveries are'} waiting. Oldest: {sname}, {ago}."
        ml = f"{n} ലോഡ് വരാനുണ്ട്. ഏറ്റവും പഴയത് {sname}, " + ("ഇന്ന് ഓർഡർ ചെയ്തത്." if days <= 0 else f"{days} ദിവസം മുമ്പ് ഓർഡർ ചെയ്തത്.")
    metrics = [_metric("Waiting", n, tone="warn" if n else "good"), _metric("Over 7 days", sum(1 for r in rows if r["value"] >= 7), tone="bad" if any(r["value"] >= 7 for r in rows) else None)]
    if money and n:
        from app.services.trade_purchase_service import get_trade_purchase_delivery_pipeline

        metrics.append(_metric("Value", float((await get_trade_purchase_delivery_pipeline(ctx.db, _bid(ctx))).total_pending_amount), "money"))
    return {
        "title": "Deliveries", "period": "Now", "say": {"en": en, "ml": ml}, "metrics": metrics, "rows": rows,
        "rows_title": "Oldest first" if rows else None, "more": max(0, n - len(rows)),
        "action": {"label": "Open the oldest", "to": rows[0]["to"]} if rows else None,
    }


async def _price_points(ctx: ToolContext, item_id: uuid.UUID | None, limit: int):
    q = _lines(TradePurchaseLine, TradePurchase.purchase_date, Supplier.name).join(Supplier, Supplier.id == TradePurchase.supplier_id).where(
        TradePurchase.business_id == _bid(ctx), tq.trade_purchase_status_in_reports(), TradePurchaseLine.catalog_item_id.is_not(None),
        *([TradePurchaseLine.catalog_item_id == item_id] if item_id else []),
    ).order_by(TradePurchase.purchase_date.desc(), TradePurchase.created_at.desc()).limit(limit)
    return (await ctx.db.execute(q)).all()


async def _which_item(ctx: ToolContext, said: str) -> tuple[CatalogItem | None, dict[str, Any] | None]:
    """The item meant, or a ready answer that shows the matching items with their stock to pick from."""
    from app.services import learned_words
    from app.services.name_match import find, meant

    names = (await ctx.db.execute(select(CatalogItem.id, CatalogItem.name).where(CatalogItem.business_id == _bid(ctx), CatalogItem.deleted_at.is_(None)))).all()
    f = find(said, [(i, n) for i, n in names])
    ids = [f.exact[0]] if f.exact else [r[0] for r in f.full] or await learned_words.meant(ctx.db, _bid(ctx), "item", said) or [r[0] for r in meant(said, f.near)]
    more, ids = max(0, len(ids) - MAX_ROWS), ids[:MAX_ROWS]
    if len(ids) == 1:
        return (await ctx.db.execute(select(CatalogItem).where(CatalogItem.id == ids[0]))).scalar_one(), None
    if not ids:
        en, ml = f"No item is called {said}.", f"{said} എന്ന പേരിൽ ഐറ്റം ഇല്ല."
        return None, {"title": "Item not found", "missing": True, "say": {"en": en, "ml": ml}, "metrics": [], "rows": [], "action": {"label": "Open Stock", "to": "/stock"}}
    from app.services.unit_normalization import catalog_stock_unit

    hand = await in_hand_map(ctx.db, _bid(ctx), ids)
    items = {i.id: i for i in (await ctx.db.execute(select(CatalogItem).where(CatalogItem.id.in_(ids)))).scalars().all()}
    rows = []
    for i in (items[k] for k in ids if k in items):
        q, level, unit = float(hand[i.id]), float(i.reorder_level or 0), catalog_stock_unit(i)
        tone = "bad" if q <= 0 else "warn" if level > 0 and q <= level else "info"
        rows.append({"id": str(i.id), "title": i.name, "value": q, "unit": unit_word(unit, q), "kind": "qty", "tone": tone, "status": {"bad": "Out", "warn": "Low"}.get(tone), "to": f"/catalog/item/{i.id}"})
    return None, {
        "title": said, "period": "Now", "more": more, "say": {"en": f"{len(rows) + more} items match {said}. Here is the stock of each.", "ml": f"{said} എന്ന പേരിൽ {len(rows) + more} ഐറ്റം ഉണ്ട്. ഓരോന്നിന്റെയും സ്റ്റോക്ക് ഇതാ."},
        "metrics": [], "rows": rows,
    }


def _selling_rate(item: CatalogItem, pts: list[Any], unit: str) -> tuple[float | None, str]:
    """The newest selling rate on the item's bills in this unit, else the one saved on the item."""
    for ln, _d, _s in reversed(pts):
        if v := float(ln.selling_rate or ln.selling_cost or 0):
            return v, unit
    return float(item.default_selling_cost or 0) or None, (item.default_purchase_unit or item.default_unit or "unit").lower()


async def _item(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    from app.services.agent_reports_more import _item_of

    if not str(args.get("name") or args.get("id") or "").strip():
        raise ToolError("missing_argument", "name (the item)")
    item, pick = await _item_of(ctx, args)
    if item is None:
        return pick or {}
    from app.services.unit_normalization import catalog_stock_unit

    unit = catalog_stock_unit(item)
    hand = float((await in_hand_map(ctx.db, _bid(ctx), [item.id]))[item.id])
    level, system = float(item.reorder_level or 0), float(item.current_stock or 0)
    out, low = hand <= 0, level > 0 and hand <= level
    need = max(0.0, level - hand)
    state = "Out" if out else "Low" if low else "OK"
    en = f"{item.name}: {amount(max(0, hand), unit)} in the warehouse." + (f" That is low, order {amount(need, unit)}." if low and need else "")
    ml = f"{item.name} {amount(max(0, hand), unit)} ഉണ്ട്." + (f" കുറവാണ്, {amount(need, unit)} ഓർഡർ ചെയ്യണം." if low and need else "")
    metrics = [
        _metric("In warehouse", hand, "qty", unit=unit_word(unit, hand), tone="bad" if out else "warn" if low else "good", hint=state),
        _metric("System", system, "qty", unit=unit_word(unit, system)),
        _metric("Reorder level", level, "qty", unit=unit_word(unit, level)),
    ]
    trend = None
    if not should_redact_financials(ctx.role):
        pts = [r for r in reversed(await _price_points(ctx, item.id, 12)) if r[0].landing_cost is not None]
        last_unit = (pts[-1][0].unit or "").lower() if pts else ""
        pts = [r for r in pts if (r[0].unit or "").lower() == last_unit]
        if pts:
            ln, d, sname = pts[-1]
            rate = float(ln.landing_cost)
            en += f" Last bought at {inr(rate)} a {last_unit} from {sname} on {d.strftime('%d %b')}."
            ml += f" അവസാനം {sname} നിന്ന് {last_unit} ഒന്നിന് {num(rate)} രൂപയ്ക്ക് വാങ്ങി."
            prev = float(pts[-2][0].landing_cost) if len(pts) > 1 else 0
            metrics.append(_metric("Purchase rate", rate, "money", unit=f"a {last_unit}", change=_change(rate, prev)))
        sell, sell_unit = _selling_rate(item, pts, last_unit)
        if sell:
            en += f" Selling rate {inr(sell)} a {sell_unit}."
            ml += f" വിൽക്കുന്ന റേറ്റ് {sell_unit} ഒന്നിന് {num(sell)} രൂപ."
            metrics.append(_metric("Selling rate", sell, "money", unit=f"a {sell_unit}"))
        if len(pts) > 1:
            trend = {"title": f"Price per {last_unit}", "kind": "money", "points": [{"label": d.strftime("%d %b"), "value": float(ln.landing_cost)} for ln, d, _ in pts]}
    from app.services import buying_memory

    known = (await buying_memory.sellers(ctx.db, _bid(ctx), [item.id], money=False)).get(str(item.id))
    return {
        "title": item.name, "about": item.name, "period": "Now", "say": {"en": en, "ml": ml}, "metrics": metrics, "trend": trend, "rows": [],
        "source": {"date": known["last"]["booked"], "to": f"/purchase/detail/{known['last']['purchase_id']}"} if known else None,
        "calls": _calls(known["sellers"], [known["last"]["broker"]]) if known else None,
        "action": {"label": "Order this item", "to": f"/purchase/new?items={item.id}"} if low and _may_buy(ctx) else {"label": "Open item", "to": f"/catalog/item/{item.id}"},
    }


def _calls(suppliers: list[dict[str, Any] | None], brokers: list[dict[str, Any] | None]) -> list[dict[str, Any]]:
    """People to ring, each once."""
    out, seen = [], set()
    for role, people in (("Supplier", suppliers), ("Broker", brokers)):
        for p in people:
            if p and p["id"] not in seen:
                seen.add(p["id"])
                out.append({"role": role, "id": p["id"], "name": p["name"], "phone": p["phone"]})
    return out[:4]


async def _sellers(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    """Who sells it, learned from the bills; or the number of a supplier or broker."""
    from app.models import CategoryType, ItemCategory
    from app.services import buying_memory as B
    from app.services import learned_words
    from app.services.agent_purchase_card import _norm
    from app.services.name_match import find, meant

    said = str(args.get("name") or "").strip()
    if not said:
        raise ToolError("missing_argument", "name (an item, a kind of item, or a person)")
    db, bid = ctx.db, _bid(ctx)

    # 1. A person's name.
    for M, col, role in ((Supplier, "suppliers", "supplier"), (Broker, "brokers", "broker")):
        people = (await db.execute(select(M.id, M.name).where(M.business_id == bid))).all()
        got = find(said, [(i, n) for i, n in people])
        hit = [got.exact[0]] if got.exact else [r[0] for r in got.full] or await learned_words.meant(db, bid, role, said)
        if 0 < len(hit) <= 4:
            known = (await B.people(db, bid, set(hit) if role == "supplier" else set(), set(hit) if role == "broker" else set()))[role == "broker"]
            items = await B.usual_items(db, bid, **{col: hit}, money=False, limit=5)
            who = [known[i] for i in hit if i in known]
            p = who[0]
            en = f"{p['name']}: " + ("the number is ready, tap Call." if p["phone"] else "no phone number is saved.") if len(who) == 1 else f"{len(who)} people are called {said}."
            ml = f"{p['name']}: " + ("നമ്പർ സ്ക്രീനിലുണ്ട്, Call അമർത്തിക്കോളൂ." if p["phone"] else "നമ്പർ സേവ് ചെയ്തിട്ടില്ല.") if len(who) == 1 else f"{said} എന്ന പേരിൽ {len(who)} പേരുണ്ട്."
            rows = [{"id": x["id"], "title": x["name"], "sub": f"Last {date.fromisoformat(x['booked']).strftime('%d %b')}", "value": x["qty"], "kind": "qty", "unit": unit_word(x["unit"], x["qty"]), "to": f"/catalog/item/{x['id']}"} for x in items.get(str(hit[0]), [])] if len(hit) == 1 else []
            return {"title": said if len(who) > 1 else p["name"], "say": {"en": en, "ml": ml}, "metrics": [], "calls": _calls(who, []) if role == "supplier" else _calls([], who), "rows": rows, "rows_title": "Usual items" if rows else None}

    # 2. An item, or a kind of item.
    words = [[_stem(w) for w in _norm(t).split()] for t in learned_words.meanings(said)]
    names = (await db.execute(
        select(CatalogItem.id, CatalogItem.name, CategoryType.name, ItemCategory.name).join(ItemCategory, ItemCategory.id == CatalogItem.category_id)
        .outerjoin(CategoryType, CategoryType.id == CatalogItem.type_id).where(CatalogItem.business_id == bid, CatalogItem.deleted_at.is_(None))
    )).all()
    got = find(said, [(r[0], r[1]) for r in names])
    ids = [r[0] for r in got.full] or [r[0] for r in names if any(ws and all(w in _norm(" ".join(x or "" for x in r[1:])) for w in ws) for ws in words)] or await learned_words.items_for(db, bid, said)
    if not ids:
        ids = [r[0] for r in meant(said, got.near)]
    known = await B.sellers(db, bid, ids[:300], money=False)
    if not known:
        en, ml = f"No purchase of {said} is saved yet, so I do not know who sells it.", f"{said} വാങ്ങിയ ബിൽ ഇല്ല. അതുകൊണ്ട് ആരാണ് തരുന്നതെന്ന് അറിയില്ല."
        return {"title": said, "say": {"en": en, "ml": ml}, "metrics": [], "rows": [], "action": {"label": "Open Contacts", "to": "/contacts"} if not should_redact_financials(ctx.role) else None}
    order = sorted(known.items(), key=lambda kv: kv[1]["last"]["booked"], reverse=True)
    score: dict[str, list[Any]] = {}
    for _, k in order:
        for place, s in enumerate(k["sellers"]):
            score.setdefault(s["id"], [0, s])[0] += 2 - place
    ranked = [v[1] for v in sorted(score.values(), key=lambda v: -v[0])]
    title_of = {str(r[0]): r[1] for r in names}
    last = order[0][1]["last"]
    top = ranked[0]["name"] if ranked else (last["supplier"] or {}).get("name", "")
    when, how = date.fromisoformat(last["booked"]), amount(last["qty"], last["unit"])
    what = title_of.get(order[0][0], said) if len(known) == 1 else said
    en = f"{top} usually sells {what}. Last bought {how} on {when.strftime('%d %b')}."
    ml = f"{what} സാധാരണ തരുന്നത് {top} ആണ്. അവസാനം {how} വാങ്ങി, {when.strftime('%d %b')}."
    return {
        "title": what, "source": {"date": last["booked"], "to": f"/purchase/detail/{last['purchase_id']}"}, "say": {"en": en, "ml": ml}, "metrics": [], "calls": _calls(ranked[:2], [k["last"]["broker"] for _, k in order[:3]]),
        "rows": [{"id": i, "title": title_of.get(i, ""), "sub": f"{(k['last']['supplier'] or {}).get('name', '')}, {date.fromisoformat(k['last']['booked']).strftime('%d %b')}", "value": k["last"]["qty"], "kind": "qty",
                  "unit": unit_word(k["last"]["unit"], k["last"]["qty"]), "to": f"/catalog/item/{i}"} for i, k in order[:MAX_ROWS]],
        "rows_title": "Last bought", "more": max(0, len(known) - MAX_ROWS),
    }


def _stem(w: str) -> str:
    return w[:-1] if len(w) > 4 and w.endswith("s") else w


async def _prices(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    if str(args.get("name") or "").strip():
        return await _item(ctx, args, today)
    seen: dict[Any, list[Any]] = {}
    for ln, d, sname in await _price_points(ctx, None, 600):
        seen.setdefault((ln.catalog_item_id, (ln.unit or "").lower()), []).append((ln, d, sname))
    moves = []
    for (iid, unit), rows in seen.items():
        if len(rows) < 2 or not rows[1][0].landing_cost:
            continue
        now_v, was = float(rows[0][0].landing_cost or 0), float(rows[1][0].landing_cost)
        ch = _change(now_v, was)
        if ch and abs(ch) >= 1:
            moves.append({
                "id": str(iid), "title": rows[0][0].item_name, "sub": f"Was {inr(was)} a {unit}. {'Up' if ch > 0 else 'Down'} {num(abs(ch))}%", "value": now_v, "kind": "money",
                "tone": "bad" if ch > 0 else "good", "status": f"{'Up' if ch > 0 else 'Down'} {num(abs(ch))}%", "to": f"/catalog/item/{iid}", "_c": abs(ch), "_up": ch > 0,
            })
    moves.sort(key=lambda m: -m["_c"])
    up, down = sum(m["_up"] for m in moves), sum(not m["_up"] for m in moves)
    if not moves:
        en, ml = "No price changes between your last two purchases of any item.", "ഒരു ഐറ്റത്തിന്റെയും വില മാറിയിട്ടില്ല."
    else:
        t = moves[0]
        en = f"{up} {'price' if up == 1 else 'prices'} went up and {down} came down. Biggest change: {t['title']}, {t['status'].lower()}."
        ml = f"{up} ഐറ്റത്തിന് വില കൂടി, {down} എണ്ണത്തിന് കുറഞ്ഞു. ഏറ്റവും വലിയ മാറ്റം {t['title']}, {num(t['_c'])}% {'കൂടി' if t['_up'] else 'കുറഞ്ഞു'}."
    n = len(moves)
    return {
        "title": "Price changes", "period": "Last two purchases", "say": {"en": en, "ml": ml},
        "metrics": [_metric("Went up", up, tone="bad" if up else None), _metric("Came down", down, tone="good" if down else None)],
        "rows": [{k: v for k, v in m.items() if k[0] != "_"} for m in moves[:MAX_ROWS]], "rows_title": "Biggest changes" if moves else None,
        "more": max(0, n - MAX_ROWS), "action": {"label": "Open reports", "to": "/reports"},
    }


async def run_report(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    topic = str(args.get("topic") or "").strip().lower()
    if topic not in TOPICS:
        raise ToolError("bad_argument", "topic must be one of " + ", ".join(TOPICS))
    if topic in MONEY_TOPICS and (should_redact_financials(ctx.role) or not (ctx.role == "owner" or ctx.permissions.get("reports_access"))):
        raise ToolError("forbidden", "This person may not see purchase amounts or prices.")
    if topic == "stock" and str(args.get("name") or "").strip().lower() not in {"", "all", "warehouse", "shop", "total", "everything", "stock", "items"}:
        topic = "item"  # the stock of a named thing is never the whole warehouse
    today = business_today()
    from app.services import agent_reports_more as M
    from app.services import agent_reports_work as W

    if topic in ("lists", "stock") and str(args.get("show") or "").strip().lower() in M.LISTS:
        out = await M.listing(ctx, args, today)
    elif topic in ("suppliers", "brokers"):
        out = await _who(ctx, args, today, topic[:-1])
    elif topic in ("supplier", "broker"):
        out = await M.person(ctx, args, today, topic)
    else:
        fn = {"purchases": _purchases, "item": _item, "sellers": _sellers, "stock": _stock, "low_stock": _low, "sold": _sold, "not_checked": _not_checked, "deliveries": _deliveries, "prices": _prices, "staff": W.staff, "alerts": W.alerts, "status": W.status, "lists": _lists,
              "bill": M.bill, "payments": M.payments, "history": M.history, "moving": M.moving, "category": M.category, "how_to": M.how_to}[topic]
        out = await fn(ctx, args, today)
    if topic in DATED:
        key, a, b, _, _ = resolve_period(args, today, DATED[topic])
        out["dates"] = {"key": key, "from": a.isoformat(), "to": b.isoformat()}
        out["again"] = {"topic": topic, **{k: args[k] for k in ("name", "show") if args.get(k)}}
    _chart(out, str(args.get("chart") or "").strip().lower())
    return {"topic": topic, **{k: v for k, v in out.items() if v is not None}}


def _chart(out: dict[str, Any], asked: str) -> None:
    """The chart that suits the figures: bars to compare, a pie for shares of one whole, a line for a price. What was asked for wins only when it makes sense."""
    bars, trend = out.get("bars"), out.get("trend")
    if bars and not (bars.get("total") and len(bars["items"]) > 1):
        bars.pop("total", None)
        bars.pop("chart", None)
    if asked == "pie" and bars and bars.get("total"):
        bars["chart"], out["open"] = "pie", "bars"
    elif asked in ("bar", "bars") and (bars or trend):
        if bars:
            bars.pop("chart", None)
        out["open"] = "bars" if bars else "trend"
    elif asked == "line" and trend:
        trend["chart"], out["open"] = "line", "trend"


def say(result: dict[str, Any], lang: str) -> str:
    s = result.get("say") or {}
    return str(s.get(lang) or s.get("en") or "")
