"""Answers about one record: a bill, a supplier or broker, what is owed, the history of an item, slow stock, a category,
and how something is done in the app. Every figure comes from the same rows the matching page shows."""
from __future__ import annotations

import json
import re
import uuid
from datetime import date, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from app.models import Broker, CatalogItem, Supplier, TradePurchase
from app.services.agent_reports import _STAGE, MAX_ROWS, _calls, _metric, _which_item, amount, inr, num, unit_word
from app.services.business_time import business_tz
from app.services.staff_view import should_redact_financials
from app.services.stock_in_hand import in_hand_map
from app.services.tool_registry import ToolContext, ToolError

_DEAD = ("deleted", "cancelled", "draft")
_ML_STAGE = {"Ordered": "ഓർഡർ ചെയ്തു, ഇനിയും എത്തിയിട്ടില്ല", "Sent": "അയച്ചു", "On the way": "വഴിയിലാണ്", "Arrived, not counted": "എത്തി, എണ്ണിയിട്ടില്ല", "Being counted": "എണ്ണുന്നു", "Counted": "എണ്ണി", "Part received": "കുറച്ച് കിട്ടി", "Received": "സാധനം കിട്ടി"}


def _bid(ctx: ToolContext) -> uuid.UUID:
    return uuid.UUID(str(ctx.business_id))


def _uuid(v: Any) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(v))
    except ValueError:
        return None


def _money(ctx: ToolContext) -> bool:
    return not should_redact_financials(ctx.role)


def balance(p: TradePurchase) -> float:
    if (p.status or "") in _DEAD:
        return 0.0
    return max(0.0, round(float(p.total_amount or 0) - float(p.paid_amount or 0), 2))


def due_on(p: TradePurchase) -> date | None:
    from app.services.trade_purchase_service import _due_date_from

    return p.due_date or _due_date_from(p.purchase_date, p.payment_days)


def stage(p: TradePurchase) -> str:
    if p.stock_committed_at or p.is_delivered:
        return "Received"
    return _STAGE.get(p.delivery_status or "pending", "Received" if (p.delivery_status or "") in ("stock_committed", "completed", "delivered") else "Ordered")


def _missing(title: str, en: str, ml: str, to: tuple[str, str] | None = None) -> dict[str, Any]:
    return {"title": title, "say": {"en": en, "ml": ml}, "metrics": [], "rows": [], "missing": True, "action": {"label": to[0], "to": to[1]} if to else None}


# ------------------------------------------------------------------ one bill

async def bill(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    said = str(args.get("name") or args.get("id") or "").strip()
    if not said:
        raise ToolError("missing_argument", "name (the bill number, or the supplier for their last bill)")
    T = TradePurchase
    base = select(T).options(selectinload(T.lines), selectinload(T.supplier_row), selectinload(T.broker_row)).where(T.business_id == _bid(ctx), T.status != "deleted")
    p = None
    if ident := _uuid(args.get("id")) or _uuid(said):
        p = (await ctx.db.execute(base.where(T.id == ident))).scalar_one_or_none()
    digits = re.findall(r"\d+", said)
    if p is None and digits:
        low = said.lower().replace(" ", "")
        rows = (await ctx.db.execute(base.where((func.lower(T.human_id) == low) | (func.lower(T.invoice_number) == low)).order_by(T.purchase_date.desc()).limit(1))).scalars().all()
        if not rows:  # "bill 12": the last number of PUR-2026-0012, the newest one first
            near = (await ctx.db.execute(base.where(T.human_id.like(f"%{int(digits[-1])}")).order_by(T.created_at.desc()).limit(60))).scalars().all()
            rows = [x for x in near if (m := re.search(r"(\d+)$", x.human_id or "")) and int(m.group(1)) == int(digits[-1])][:1]
        p = rows[0] if rows else None
    if p is None and re.search(r"[A-Za-z\u0d00-\u0d7f]{3}", said) and not re.fullmatch(r"(?i)\s*(bill|pur|purchase)[\s\-\d]*", said):
        who = await _person_ids(ctx, said, "supplier")
        if len(who) == 1:
            p = (await ctx.db.execute(base.where(T.supplier_id == who[0]).order_by(T.purchase_date.desc(), T.created_at.desc()).limit(1))).scalars().first()
    if p is None:
        return _missing("Bill not found", f"No bill {said} is saved in Harisree.", f"{said} എന്ന ബിൽ Harisree-യിൽ ഇല്ല.", ("Open Purchases", "/purchase"))
    money, sup = _money(ctx), (p.supplier_row.name if p.supplier_row else "")
    now, days, owed, due = stage(p), (today - p.purchase_date).days, balance(p), due_on(p)
    dead = (p.status or "") == "cancelled"
    n = len(p.lines)
    en = f"Bill {p.human_id} from {sup}, {p.purchase_date:%d %b %Y}: {n} {'item' if n == 1 else 'items'}."
    ml = f"{p.human_id}, {sup}, {p.purchase_date:%d %b %Y}: {n} ഐറ്റം."
    if dead:
        en, ml = en + " This bill is cancelled.", ml + " ഈ ബിൽ ക്യാൻസൽ ചെയ്തതാണ്."
    else:
        en += " The goods are received." if now == "Received" else f" {now}, {days} {'day' if days == 1 else 'days'} since the order."
        ml += f" {_ML_STAGE[now]}." + (f" {days} ദിവസമായി." if now != "Received" and days > 0 else "")
    metrics = []
    if money:
        total, paid = float(p.total_amount or 0), float(p.paid_amount or 0)
        metrics = [_metric("Total", total, "money"), _metric("Paid", paid, "money"), _metric("Balance", owed, "money", tone="warn" if owed else "good", hint=f"Due {due:%d %b}" if owed and due else None)]
        if not dead:
            en += f" Total {inr(total)}, " + (f"balance {inr(owed)}" + (f", due on {due:%d %b}" if due else "") + "." if owed else "all paid.")
            ml += f" ആകെ {num(round(total))} രൂപ, " + (f"ബാക്കി {num(round(owed))} രൂപ." if owed else "മുഴുവൻ കൊടുത്തു.")
    rows = []
    for x in p.lines[:MAX_ROWS]:
        q, u = float(x.qty or 0), (x.unit or "").lower()
        r = float(x.landing_cost or 0)
        rows.append({"id": str(x.id), "title": x.item_name, "sub": f"{inr(r)} a {u}" if money and r else None, "value": q, "unit": unit_word(u, q), "kind": "qty", **({"to": f"/catalog/item/{x.catalog_item_id}"} if x.catalog_item_id else {})})
    share = str(args.get("show") or "").lower() == "share" and not dead
    if share:  # which person gets it is always chosen by hand
        en, ml = f"Bill {p.human_id} from {sup} is ready to send. Tap Send the PDF, then choose the person.", f"{p.human_id}, {sup}, അയക്കാൻ റെഡിയാണ്. Send the PDF തൊട്ട്, ആർക്കാണെന്ന് തിരഞ്ഞെടുക്കൂ."
    return {
        "title": f"Bill {p.human_id}", "period": f"{p.purchase_date:%d %b %Y}", "say": {"en": en, "ml": ml}, "metrics": metrics, "rows": rows, "rows_title": "Items" if rows else None, "more": max(0, n - len(rows)),
        "about": sup, "calls": None, "action": {"label": "Send the PDF", "to": f"/purchase/detail/{p.id}#share"} if share else {"label": "Open bill", "to": f"/purchase/detail/{p.id}"}, "source": {"date": p.purchase_date.isoformat(), "to": f"/purchase/detail/{p.id}"},
    }


# ------------------------------------------------------------------ one supplier or broker

async def _person_ids(ctx: ToolContext, said: str, what: str) -> list[uuid.UUID]:
    from app.services import learned_words
    from app.services.name_match import find, meant

    M: Any = Supplier if what == "supplier" else Broker
    if ident := _uuid(said):
        return list((await ctx.db.execute(select(M.id).where(M.business_id == _bid(ctx), M.id == ident))).scalars().all())
    people = (await ctx.db.execute(select(M.id, M.name).where(M.business_id == _bid(ctx)))).all()
    got = find(said, [(i, n) for i, n in people])
    return [got.exact[0]] if got.exact else [r[0] for r in got.full] or await learned_words.meant(ctx.db, _bid(ctx), what, said) or [r[0] for r in meant(said, got.near)][:4]


async def _bills_of(ctx: ToolContext, *where: Any) -> list[TradePurchase]:
    T = TradePurchase
    q = select(T).options(selectinload(T.lines), selectinload(T.supplier_row)).where(T.business_id == _bid(ctx), T.status.notin_(_DEAD), *where)
    return list((await ctx.db.execute(q.order_by(T.purchase_date.desc(), T.created_at.desc()))).scalars().all())


def _bill_row(p: TradePurchase, today: date, money: bool, title: str) -> dict[str, Any]:
    when = "Today" if p.purchase_date == today else "Yesterday" if p.purchase_date == today - timedelta(days=1) else f"{p.purchase_date:%d %b}"
    what = p.lines[0].item_name if len(p.lines) == 1 else f"{len(p.lines)} items"
    row = {"id": str(p.id), "title": title, "sub": f"{when} · {what} · {p.human_id}", "to": f"/purchase/detail/{p.id}"}
    if money:
        return {**row, "value": float(p.total_amount or 0), "kind": "money"}
    return {**row, "value": len(p.lines), "kind": "qty", "unit": "item" if len(p.lines) == 1 else "items"}


async def person(ctx: ToolContext, args: dict[str, Any], today: date, what: str) -> dict[str, Any]:
    from app.services import buying_memory as B
    from app.services.trade_purchase_service import stale_pending_cutoff

    said = str(args.get("id") or args.get("name") or "").strip()
    if not said:
        raise ToolError("missing_argument", f"name (the {what})")
    ids, money = await _person_ids(ctx, said, what), _money(ctx)
    if not ids:
        other = "broker" if what == "supplier" else "supplier"
        if await _person_ids(ctx, said, other):
            return await person(ctx, args, today, other)
        return _missing(f"{what.title()} not found", f"No {what} called {said} is saved in Harisree.", f"{said} എന്ന {what} Harisree-യിൽ ഇല്ല.", ("Open Contacts", "/contacts") if money else None)
    known = (await B.people(ctx.db, _bid(ctx), set(ids) if what == "supplier" else set(), set(ids) if what == "broker" else set()))[what == "broker"]
    who = [known[i] for i in ids if i in known]
    if len(who) > 1:
        names = ", ".join(w["name"] for w in who[:2])
        return {"title": said, "say": {"en": f"{len(who)} names match {said}: {names}. Which one?", "ml": f"{said} എന്ന പേരിൽ {len(who)} പേരുണ്ട്: {names}. ഏതാണ്?"}, "metrics": [], "calls": _calls(who, []) if what == "supplier" else _calls([], who), "rows": []}
    p = who[0]
    T = TradePurchase
    bills = await _bills_of(ctx, (T.supplier_id if what == "supplier" else T.broker_id) == ids[0])
    usual = (await B.usual_items(ctx.db, _bid(ctx), **{what + "s": ids}, money=False, limit=5)).get(str(ids[0]), [])
    # The same rule as every pending count in the app: a bill older than that is a clean-up job, said apart.
    live = [b for b in bills if stage(b) != "Received"]
    waiting = [b for b in live if b.purchase_date >= stale_pending_cutoff()]
    owed = round(sum(balance(b) for b in bills), 2)
    if not bills:
        en, ml = f"{p['name']}: no bill is saved yet.", f"{p['name']}: ഒരു ബില്ലും സേവ് ചെയ്തിട്ടില്ല."
    else:
        last = bills[0]
        en = f"{p['name']}: {len(bills)} {'bill' if len(bills) == 1 else 'bills'}, the last on {last.purchase_date:%d %b}."
        ml = f"{p['name']}: {len(bills)} ബിൽ, അവസാനത്തേത് {last.purchase_date:%d %b}."
        if usual:
            en, ml = en + f" Usually {usual[0]['name']}.", ml + f" സാധാരണ {usual[0]['name']}."
        if money and what == "supplier":
            en += f" Balance to pay {inr(owed)}." if owed else " Nothing is left to pay."
            ml += f" കൊടുക്കാൻ ബാക്കി {num(round(owed))} രൂപ." if owed else " കൊടുക്കാൻ ഒന്നും ബാക്കിയില്ല."
        if waiting:
            en, ml = en + f" {len(waiting)} {'delivery is' if len(waiting) == 1 else 'deliveries are'} still to come.", ml + f" {len(waiting)} ലോഡ് വരാനുണ്ട്."
        if old := len(live) - len(waiting):
            en, ml = en + f" {old} old {'bill was' if old == 1 else 'bills were'} never marked received.", ml + f" {old} പഴയ ബിൽ കിട്ടിയതായി എഴുതിയിട്ടില്ല."
    metrics = [_metric("Bills", len(bills))]
    if money:
        metrics.append(_metric("Bought", round(sum(float(b.total_amount or 0) for b in bills), 2), "money"))
        if what == "supplier":
            metrics.append(_metric("Balance", owed, "money", tone="warn" if owed else "good"))
    metrics.append(_metric("To come", len(waiting), tone="warn" if waiting else None))
    page = f"/{what}/{ids[0]}"
    return {
        "title": p["name"], "about": p["name"], "period": "All bills", "say": {"en": en, "ml": ml}, "metrics": metrics, "calls": _calls([p], []) if what == "supplier" else _calls([], [p]),
        "rows": [{"id": x["id"], "title": x["name"], "sub": f"Last {date.fromisoformat(x['booked']):%d %b}", "value": x["qty"], "kind": "qty", "unit": unit_word(x["unit"], x["qty"]), "to": f"/catalog/item/{x['id']}"} for x in usual],
        "rows_title": "Usual items" if usual else None,
        "bills": [_bill_row(b, today, money, b.supplier_row.name if b.supplier_row else p["name"]) for b in bills[:MAX_ROWS]] or None, "bills_more": max(0, len(bills) - MAX_ROWS),
        "action": {"label": "Open", "to": page} if money else None,
        "source": {"date": bills[0].purchase_date.isoformat(), "to": f"/purchase/detail/{bills[0].id}"} if bills else None,
    }


# ------------------------------------------------------------------ what we owe

async def payments(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    T, who, extra = TradePurchase, "", []
    if said := str(args.get("name") or "").strip():
        ids = await _person_ids(ctx, said, "supplier")
        if len(ids) != 1:
            return await person(ctx, args, today, "supplier")
        extra = [T.supplier_id == ids[0]]
        who = (await ctx.db.execute(select(Supplier.name).where(Supplier.id == ids[0]))).scalar_one()
    open_ = [b for b in await _bills_of(ctx, *extra) if balance(b) > 0]
    open_.sort(key=lambda b: due_on(b) or date.max)
    late = [b for b in open_ if (d := due_on(b)) and d < today]
    soon = [b for b in open_ if (d := due_on(b)) and today <= d <= today + timedelta(days=7)]
    total, late_sum = round(sum(map(balance, open_)), 2), round(sum(map(balance, late)), 2)
    if not open_:
        en, ml = f"Nothing is left to pay{f' to {who}' if who else ''}.", f"{f'{who}: ' if who else ''}കൊടുക്കാൻ ഒന്നും ബാക്കിയില്ല."
    else:
        en = f"{inr(total)} is to be paid{f' to {who}' if who else ''} on {len(open_)} {'bill' if len(open_) == 1 else 'bills'}."
        ml = f"{f'{who}: ' if who else ''}{len(open_)} ബില്ലിൽ {num(round(total))} രൂപ കൊടുക്കാനുണ്ട്."
        if late:
            en, ml = en + f" {len(late)} {'is' if len(late) == 1 else 'are'} late, {inr(late_sum)}.", ml + f" അതിൽ {len(late)} എണ്ണം വൈകി, {num(round(late_sum))} രൂപ."
        elif soon:
            en, ml = en + f" {len(soon)} {'bill is' if len(soon) == 1 else 'bills are'} due in the next 7 days.", ml + f" {len(soon)} ബിൽ അടുത്ത 7 ദിവസത്തിനുള്ളിൽ കൊടുക്കണം."
    rows = []
    for b in open_[:MAX_ROWS]:
        d = due_on(b)
        n = (today - d).days if d else 0
        rows.append({"id": str(b.id), "title": b.supplier_row.name if b.supplier_row else "", "sub": f"{b.human_id} · " + (f"Due {d:%d %b}" if d else "No due date"), "value": balance(b), "kind": "money",
                     "tone": "bad" if n > 0 else "info", "status": f"{n} {'day' if n == 1 else 'days'} late" if n > 0 else None, "to": f"/purchase/detail/{b.id}"})
    return {
        "title": f"To pay {who}" if who else "To pay", "period": "Now", "say": {"en": en, "ml": ml},
        "metrics": [_metric("To pay", total, "money"), _metric("Late", late_sum, "money", tone="bad" if late else "good"), _metric("Bills", len(open_))],
        "rows": rows, "rows_title": "Pay first" if rows else None, "more": max(0, len(open_) - len(rows)), "action": {"label": "Open the first bill", "to": rows[0]["to"]} if rows else {"label": "Open Purchases", "to": "/purchase"},
    }


# ------------------------------------------------------------------ what happened to one item

_EVENT = {
    "quick_purchase": ("Purchase added", "പർച്ചേസ് ചേർത്തു"), "physical_count": ("Counted", "എണ്ണി"), "delivery_receive": ("Goods received", "സാധനം കിട്ടി"),
    "damage": ("Damage", "കേടായി"), "correction": ("System stock corrected", "സിസ്റ്റം സ്റ്റോക്ക് തിരുത്തി"), "sale": ("Sale", "വിറ്റു"),
}


async def history(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    from app.routers.stock.stock_detail import stock_item_activity
    from app.services.unit_normalization import catalog_stock_unit

    said = str(args.get("name") or "").strip()
    if not said and not args.get("id"):
        raise ToolError("missing_argument", "name (the item)")
    item, pick = await _item_of(ctx, args)
    if item is None:
        return pick or {}
    out = await stock_item_activity(_bid(ctx), item.id, ctx.db, ctx.membership, limit=40, offset=0, kind=None)
    unit = catalog_stock_unit(item)
    rows = []
    for e in out.activity:
        en, ml = _EVENT.get(e.kind, (e.title, e.title))
        at = (e.created_at if e.created_at.tzinfo else e.created_at.replace(tzinfo=timezone.utc)).astimezone(business_tz())
        delta = float(e.delta_qty) if e.delta_qty is not None else None
        rows.append({"id": e.id, "title": en, "_ml": ml, "_who": e.actor_name or "", "_at": at, "_d": delta, "sub": " · ".join(x for x in (f"{at:%d %b, %H:%M}", e.actor_name) if x), "value": delta or 0,
                     "text": (f"{num(e.qty_before)} → {num(e.qty_after)}" if e.qty_before is not None and e.qty_after is not None else None), "unit": unit_word(e.unit or unit, abs(delta or 0)), "kind": "qty"})
    if not rows:
        en, ml = f"{item.name}: nothing is written about it yet.", f"{item.name}: ഇതുവരെ ഒന്നും എഴുതിയിട്ടില്ല."
    else:
        t = rows[0]
        moved = f", {'+' if t['_d'] > 0 else '-'}{amount(abs(t['_d']), unit)}" if t["_d"] else ""
        en = f"{item.name}, last: {t['title'].lower()}{moved}, {t['_at']:%d %b}{', by ' + t['_who'] if t['_who'] else ''}."
        ml = f"{item.name}, അവസാനം: {t['_ml']}{moved}, {t['_at']:%d %b}{', ' + t['_who'] if t['_who'] else ''}."
    return {
        "title": f"History of {item.name}", "about": item.name, "period": "Newest first", "say": {"en": en, "ml": ml}, "metrics": [], "rows": [{k: v for k, v in r.items() if k[0] != "_" and v is not None} for r in rows[:MAX_ROWS]],
        "rows_title": "What happened" if rows else None, "more": max(0, len(rows) - MAX_ROWS), "action": {"label": "Open item", "to": f"/catalog/item/{item.id}"},
    }


async def _item_of(ctx: ToolContext, args: dict[str, Any]) -> tuple[CatalogItem | None, dict[str, Any] | None]:
    if ident := _uuid(args.get("id")):
        item = (await ctx.db.execute(select(CatalogItem).where(CatalogItem.id == ident, CatalogItem.business_id == _bid(ctx), CatalogItem.deleted_at.is_(None)))).scalar_one_or_none()
        if item is not None:
            return item, None
    return await _which_item(ctx, str(args.get("name") or "").strip())


# ------------------------------------------------------------------ slow, fast and not moving

async def moving(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    from app.routers.operations import operational_reports_summary

    s = await operational_reports_summary(_bid(ctx), ctx.db, ctx.membership, stale_days=30)
    have = [i for i in s["items"] if i["current_stock"] > 0]
    dead = sorted((i for i in have if i["movement_status"] == "dead"), key=lambda i: (-min(i["idle_days"], 998), -i["current_stock"]))
    slow = sorted((i for i in have if i["movement_status"] in ("slow", "very_slow")), key=lambda i: -i["idle_days"])
    fast = sorted((i for i in have if i["used_7d"] > 0), key=lambda i: -i["used_7d"])
    which = str(args.get("show") or "").lower()
    first = fast if which == "fast" else slow if which == "slow" else dead or slow
    n = {"dead": len(dead), "slow": len(slow), "fast": len(fast)}
    en = f"{n['dead']} {'item is' if n['dead'] == 1 else 'items are'} not moving, {n['slow']} {'is' if n['slow'] == 1 else 'are'} slow and {n['fast']} {'is' if n['fast'] == 1 else 'are'} fast."
    ml = f"{n['dead']} ഐറ്റം അനങ്ങുന്നില്ല, {n['slow']} എണ്ണം പതുക്കെ, {n['fast']} എണ്ണം വേഗം."
    if first:
        t = first[0]
        q = amount(t["current_stock"], (t["unit"] or "").lower())
        en, ml = en + f" First: {t['name']}, {q} in stock.", ml + f" ആദ്യം {t['name']}, {q} ഉണ്ട്."
    rows = [{"id": i["id"], "title": i["name"], "sub": ("Used in the last 7 days" if i["used_7d"] > 0 else "No purchase or change is written" if i["idle_days"] >= 999 else f"No movement for {i['idle_days']} days"), "value": i["current_stock"],
             "unit": unit_word(i["unit"], i["current_stock"]), "kind": "qty", "tone": "info" if i["used_7d"] > 0 else "warn", "to": f"/catalog/item/{i['id']}"} for i in first[:MAX_ROWS]]
    return {
        "title": "Slow and fast stock", "period": "Now", "say": {"en": en, "ml": ml}, "metrics": [_metric("Not moving", n["dead"], tone="warn" if n["dead"] else "good"), _metric("Slow", n["slow"]), _metric("Fast", n["fast"], tone="good" if n["fast"] else None)],
        "rows": rows, "rows_title": ("Fast" if first is fast else "Slow" if first is slow else "Not moving") if rows else None, "more": max(0, len(first) - len(rows)), "action": {"label": "Open Stock", "to": "/stock"},
    }


# ------------------------------------------------------------------ one category or subcategory

async def category(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    from app.models import CategoryType, ItemCategory
    from app.services import agent_reports as R
    from app.services.name_match import find, meant
    from app.services.unit_normalization import catalog_stock_unit

    said, ident = str(args.get("name") or "").strip(), _uuid(args.get("id"))
    if not said and not ident:
        raise ToolError("missing_argument", "name (the category)")
    cats = [(c, n, CatalogItem.category_id == c) for c, n in (await ctx.db.execute(select(ItemCategory.id, ItemCategory.name).where(ItemCategory.business_id == _bid(ctx)))).all()]
    subs = [(t, n, CatalogItem.type_id == t) for t, n in (await ctx.db.execute(select(CategoryType.id, CategoryType.name).join(ItemCategory, ItemCategory.id == CategoryType.category_id).where(ItemCategory.business_id == _bid(ctx)))).all()]
    hit = None
    for group in (cats, subs):
        if ident:
            hit = hit or next((g for g in group if g[0] == ident), None)
        elif hit is None:
            got = find(said, [(g[0], g[1]) for g in group])
            near = meant(said, got.near)
            found = got.exact or (got.full[0] if len(got.full) == 1 else None) or (near[0] if len(near) == 1 else None)
            hit = next((g for g in group if found and g[0] == found[0]), None)
    if hit is None:
        return _missing("Category not found", f"No category called {said} is saved in Harisree.", f"{said} എന്ന category Harisree-യിൽ ഇല്ല.", ("Open Stock", "/stock"))
    items = (await ctx.db.execute(select(CatalogItem).where(CatalogItem.business_id == _bid(ctx), CatalogItem.deleted_at.is_(None), hit[2]))).scalars().all()
    hand = await in_hand_map(ctx.db, _bid(ctx), [i.id for i in items])
    have: dict[str, float] = {}
    rows, low = [], 0
    for i in items:
        q, u, level = float(hand[i.id]), catalog_stock_unit(i), float(i.reorder_level or 0)
        have[u] = have.get(u, 0) + max(0, q)
        is_low = level > 0 and q <= level
        low += is_low
        rows.append({"id": str(i.id), "title": i.name, "value": q, "unit": unit_word(u, q), "kind": "qty", "tone": "bad" if is_low and q <= 0 else "warn" if is_low else "info", "status": ("Out" if q <= 0 else "Low") if is_low else None, "to": f"/catalog/item/{i.id}"})
    rows.sort(key=lambda r: (r["tone"] == "info", -r["value"]))
    stock = ", ".join(amount(q, u) for u, q in sorted(have.items(), key=lambda kv: -kv[1]) if q) or "nothing"
    n = len(items)
    en = f"{hit[1]}: {n} {'item' if n == 1 else 'items'}, {stock} in the warehouse." + (f" {low} {'is' if low == 1 else 'are'} low." if low else "")
    ml = f"{hit[1]}: {n} ഐറ്റം, " + (f"{stock} ഉണ്ട്." if stock != "nothing" else "സ്റ്റോക്ക് ഒന്നും ഇല്ല.") + (f" {low} എണ്ണം കുറവാണ്." if low else "")
    metrics = [_metric("Items", n), _metric("Low", low, tone="warn" if low else "good")]
    if _money(ctx) and (ctx.role == "owner" or ctx.permissions.get("reports_access")) and items:
        from app.models import TradePurchaseLine

        _, a, b, _, _ = R.resolve_period({"period": "month"}, today)
        deals, total = await R._totals(ctx, a, b, TradePurchaseLine.catalog_item_id.in_([i.id for i in items]))
        metrics.append(_metric("Bought this month", total, "money"))
        en += f" Bought this month: {inr(total)}." if deals else " Nothing was bought this month."
        ml += f" ഈ മാസം {num(round(total))} രൂപയ്ക്ക് വാങ്ങി." if deals else " ഈ മാസം ഒന്നും വാങ്ങിയില്ല."
    return {"title": hit[1], "about": hit[1], "period": "Now", "say": {"en": en, "ml": ml}, "metrics": metrics, "rows": rows[:MAX_ROWS], "rows_title": "Items" if rows else None, "more": max(0, n - MAX_ROWS), "action": {"label": "Open Stock", "to": "/stock"}}


# ------------------------------------------------------------------ how something is done

@lru_cache(maxsize=1)
def guide() -> list[dict[str, Any]]:
    """The app's own guide (web/src/features/guide/steps.ts). A test keeps the two the same."""
    return json.loads((Path(__file__).parent / "guide_steps.json").read_text(encoding="utf-8"))


def guide_keys() -> str:
    return ", ".join(f"{t['key']} ({t['title']['en']})" for t in guide())


LIST_ROWS = 50
LISTS = ("items", "suppliers", "brokers", "categories", "subcategories")
_LIST_ML = {"items": "ഐറ്റം", "suppliers": "സപ്ലയർ", "brokers": "ബ്രോക്കർ", "categories": "കാറ്റഗറി", "subcategories": "സബ് കാറ്റഗറി"}


async def listing(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    """The names themselves: "list all suppliers", "list the items with stock". Items by what is in hand, the others by name. No money, no phone."""
    from app.models import Broker, CategoryType, ItemCategory
    from app.services.staff_view import should_redact_financials
    from app.services.unit_normalization import catalog_stock_unit

    what = str(args.get("show") or "").strip().lower()
    bid, staff = _bid(ctx), should_redact_financials(ctx.role)
    rows: list[dict[str, Any]] = []
    if what == "items":
        items = (await ctx.db.execute(select(CatalogItem).where(CatalogItem.business_id == bid, CatalogItem.deleted_at.is_(None)))).scalars().all()
        hand = await in_hand_map(ctx.db, bid, [i.id for i in items])
        items = sorted(items, key=lambda i: (-float(hand[i.id]), i.name))
        n = len(items)
        rows = [{"id": str(i.id), "title": i.name, "value": float(hand[i.id]), "unit": unit_word(catalog_stock_unit(i), float(hand[i.id])), "kind": "qty", "to": f"/catalog/item/{i.id}"} for i in items[:LIST_ROWS]]
        action = {"label": "Open Stock", "to": "/stock"}
    else:
        if what in ("suppliers", "brokers"):
            M: Any = Supplier if what == "suppliers" else Broker
            q, page = select(M.id, M.name).where(M.business_id == bid), None if staff else f"/{what[:-1]}/"
        elif what == "categories":
            q, page = select(ItemCategory.id, ItemCategory.name).where(ItemCategory.business_id == bid), None
        else:
            q, page = select(CategoryType.id, CategoryType.name).join(ItemCategory, ItemCategory.id == CategoryType.category_id).where(ItemCategory.business_id == bid), None
        got = sorted((await ctx.db.execute(q)).all(), key=lambda r: r[1].lower())
        n = len(got)
        rows = [{"id": str(i), "title": name, **({"to": f"{page}{i}"} if page else {})} for i, name in got[:LIST_ROWS]]
        action = {"label": "Open Stock", "to": "/stock"} if staff or what in ("categories", "subcategories") else {"label": "Open Contacts", "to": "/contacts?tab=brokers" if what == "brokers" else "/contacts"}
    one = {"categories": "category", "subcategories": "subcategory"}.get(what, what[:-1])
    names = ", ".join(r["title"] + (f" {amount(r['value'], r['unit'])}" if what == "items" else "") for r in rows[:3])
    if not n:
        en, ml = f"No {one} is saved in Harisree.", f"Harisree-യിൽ {_LIST_ML[what]} ഒന്നും ഇല്ല."
    else:
        first = "First" if n > 3 else "They are" if n > 1 else "It is"
        en = f"There {'is' if n == 1 else 'are'} {n} {one if n == 1 else what}. {first}: {names}."
        ml = f"{n} {_LIST_ML[what]} ഉണ്ട്. {names}."
    return {
        "title": what.capitalize(), "period": "Now", "say": {"en": en, "ml": ml}, "metrics": [{"label": what.capitalize(), "value": n, "kind": "count"}],
        "rows": rows, "rows_title": ("Most in stock" if what == "items" else "By name") if rows else None, "more": max(0, n - len(rows)), "action": action,
    }


# What people say for a guide page whose title they do not know. The first that fits wins.
_GUIDE_SAID = tuple((re.compile(p, re.I), k) for p, k in (
    (r"chat ?gpt|claude|gemini app|connect", "connected-ai"), (r"photo|notebook|picture", "photo"), (r"\b(ai )?key\b|ai (cost|usage)", "ai-usage"),
    (r"receiv|goods (came|arrived)|unload", "receive"), (r"(add|new|create|make) (an? |the )?item", "item-entry"),
    (r"(add|new|create|make|enter|save|write) (an? |the )?(purchase|bill|order)|purchase entry|\bbuy\b", "purchase-new"),
    (r"count|physical", "item"), (r"scan|label|barcode|qr", "scan"), (r"(find|call|phone|search)", "search"), (r"supplier|broker|contact", "contacts"),
    (r"report", "reports"), (r"alert|notification", "alerts"), (r"deliver", "deliveries"), (r"user|staff|password|setting", "settings"),
))


def guide_key(said: str) -> str | None:
    return next((k for p, k in _GUIDE_SAID if p.search(said or "")), None)


async def how_to(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    from app.services.name_match import find

    said = str(args.get("name") or "").strip()
    t = next((x for x in guide() if x["key"] == said.lower().replace(" ", "-")), None)
    if t is None and (key := guide_key(said)):
        t = next((x for x in guide() if x["key"] == key), None)
    if t is None and said:
        got = find(said, [(x["key"], x["title"]["en"]) for x in guide()])
        key = (got.exact or (got.full[0] if got.full else None) or (got.near[0] if got.near else None) or [None])[0]
        t = next((x for x in guide() if x["key"] == key), None)
    if t is None:
        return _missing("Not in the guide", "The guide has no steps for that. Ask the owner.", "ഗൈഡിൽ അതിന്റെ സ്റ്റെപ്പുകൾ ഇല്ല. ഓണറോട് ചോദിക്കൂ.", ("Open the guide", "/settings/help"))
    return {
        "title": t["title"]["en"], "say": {"en": " ".join(s["en"] for s in t["steps"][:2]), "ml": " ".join(s["ml"] for s in t["steps"][:2])}, "metrics": [], "rows": [],
        "steps": [{"en": s["en"], "ml": s["ml"]} for s in t["steps"]],
    }
