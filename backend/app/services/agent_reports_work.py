"""Answers about people, alerts and the whole shop for some days. Same block shape as agent_reports.py."""

from __future__ import annotations

import uuid
from collections import Counter
from datetime import date, timedelta, timezone
from typing import Any

from sqlalchemy import select

from app.models import AppNotification
from app.models.user_session import StaffActivityLog
from app.services import agent_reports as R
from app.services.business_time import business_tz, day_end_utc, day_start_utc
from app.services.day_summary import WORK, day_facts, people_work, work_words
from app.services.staff_view import should_redact_financials
from app.services.stock_count_alerts import clock
from app.services.tool_registry import ToolContext, ToolError

_ML_WORK = {"counts": "എണ്ണൽ", "deliveries": "ഡെലിവറി", "stock_changes": "സ്റ്റോക്ക് മാറ്റം", "checklists": "ചെക്ക്‌ലിസ്റ്റ്", "bills": "ബില്ല്", "items": "പുതിയ ഐറ്റം"}
_DID = {
    "PHYSICAL_STOCK_COUNT": "Counted", "BARCODE_COUNT_VERIFY": "Counted", "STOCK_AUDIT_LINE": "Counted", "STOCK_UPDATE": "Changed System stock", "USAGE_LOG": "Recorded use",
    "PURCHASE_ARRIVED": "Goods arrived", "PURCHASE_VERIFIED": "Checked a delivery", "PURCHASE_STOCK_COMMITTED": "Added a delivery to stock", "CHECKLIST_COMPLETE": "Finished a checklist",
}
# What each alert is about, in words for a chart
_ALERT = {
    "count_mismatch": "Sold or missing", "stock_mismatch": "Sold or missing", "stock_variance": "System stock changed", "staff_system_stock_edit": "System stock changed", "low_stock": "Low stock",
    "damage_report": "Damage", "delivery_verified": "Deliveries", "delivery_idle": "Deliveries", "supplier_delayed": "Deliveries", "bill_removed": "Bills", "rate_change": "Bills", "payment_due_soon": "Payments", "quick_add": "Stock without a bill",
}


def may_see_team(ctx: ToolContext) -> bool:
    return ctx.role in ("owner", "admin") or (ctx.role == "manager" and bool(ctx.permissions.get("reports_access")))


def _day(at: Any) -> date:
    return (at if at.tzinfo else at.replace(tzinfo=timezone.utc)).astimezone(business_tz()).date()


def when(at: Any, today: date) -> str:
    if at is None:
        return "never"
    d = _day(at)
    return clock(at) if d == today else f"yesterday {clock(at)}" if d == today - timedelta(days=1) else d.strftime("%d %b")


async def staff(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    key, a, b, _, _ = R.resolve_period(args, today, "today")
    team, said = may_see_team(ctx), str(args.get("name") or "").strip()
    me = uuid.UUID(ctx.user_id)
    people = await people_work(ctx.db, R._bid(ctx), a, b, None if team else me)
    one = None
    if not team:
        one = people[0] if people else None
        if said and said.lower() not in ("me", "my", "myself", "i") and (one is None or not _is(said, one["name"])):
            raise ToolError("forbidden", "You can only ask about your own work. The owner can see everyone's.")
    elif said.lower() in ("me", "my", "myself", "i"):
        one = next((p for p in people if p["id"] == ctx.user_id), None)
    elif said:
        hits = [p for p in people if _is(said, p["name"])]
        if not hits:
            from app.services.agent_reports_more import _missing

            who = ", ".join(p["name"] for p in people[:5])
            return _missing("Person not found", f"No one here is called {said}. People: {who}.", f"{said} എന്ന് പേരുള്ള ആരും ഇവിടെ ഇല്ല. ഉള്ളവർ: {who}.")
        if len(hits) > 1:
            raise ToolError("ambiguous", f"Which one: {', '.join(p['name'] for p in hits[:5])}?")
        one = hits[0]
    en_w, ml_w = R._EN_PERIOD[key], R._ML_PERIOD[key]
    if one:
        return await _person(ctx, one, a, b, today, en_w, ml_w, team)
    crew = [p for p in people if p["role"] != "owner" or p["total"]]
    busy = [p for p in crew if p["total"]]
    idle = [p for p in crew if not p["work"].get("counts") and p["role"] != "owner"]
    if not busy:
        en, ml = f"{en_w}: no work is recorded yet.", f"{ml_w} ആരുടെയും പണി രേഖപ്പെടുത്തിയിട്ടില്ല."
    else:
        t = busy[0]
        en = f"{en_w} {len(busy)} of {len(crew)} people did work. Most: {t['name']}, {work_words(t['work'])}."
        ml = f"{ml_w} {len(crew)} പേരിൽ {len(busy)} പേർ പണി ചെയ്തു. കൂടുതൽ {t['name']}: {_ml_work(t['work'])}."
    if idle:
        en += f" Not counted: {', '.join(p['name'] for p in idle[:3])}{f' and {len(idle) - 3} more' if len(idle) > 3 else ''}."
        ml += f" എണ്ണാത്തവർ: {', '.join(p['name'] for p in idle[:3])}."
    return {
        "title": "Staff work", "period": R._span(a, b), "say": {"en": en, "ml": ml},
        "metrics": [R._metric("Worked", len(busy), hint=f"of {len(crew)}"), R._metric("Counts", sum(p["work"].get("counts", 0) for p in crew)), R._metric("Did not count", len(idle), tone="warn" if idle else "good")],
        "bars": {"title": "Work done", "tab": "Work", "kind": "count", "total": sum(p["total"] for p in busy), "items": [{"id": p["id"], "label": p["name"], "value": p["total"]} for p in busy[:8]]} if busy else None,
        "rows": [
            {"id": p["id"], "title": p["name"], "sub": work_words(p["work"]) if p["total"] else "No work recorded", "text": when(p["last_active"], today), "value": p["total"], "kind": "count", "tone": "info" if p["total"] else "warn"}
            for p in crew[:20]
        ],
        "rows_title": "Last active", "more": max(0, len(crew) - 20), "action": {"label": "Open activity", "to": "/home/activity"},
    }


def _is(said: str, name: str) -> bool:
    s, n = said.lower().split(), name.lower().split()
    return said.lower() in name.lower() or (bool(s) and all(any(x.startswith(w) or w.startswith(x) for x in n) for w in s))


def _ml_work(work: dict[str, int]) -> str:
    return ", ".join(f"{_ML_WORK[k]} {n}" for k, n in sorted(work.items(), key=lambda x: -x[1]) if n and k in _ML_WORK)


async def _person(ctx: ToolContext, p: dict[str, Any], a: date, b: date, today: date, en_w: str, ml_w: str, team: bool) -> dict[str, Any]:
    log = StaffActivityLog
    rows = (await ctx.db.execute(
        select(log).where(log.business_id == R._bid(ctx), log.user_id == uuid.UUID(p["id"]), log.created_at >= day_start_utc(a), log.created_at <= day_end_utc(b), log.action_type.in_(list(WORK))).order_by(log.created_at.desc()).limit(1000)
    )).scalars().all()
    you = p["id"] == ctx.user_id
    who = "you" if you else p["name"]
    if p["total"]:
        en = f"{en_w} {who} did {work_words(p['work'])}."
        ml = f"{ml_w} {'നിങ്ങൾ' if you else p['name']} ചെയ്തത്: {_ml_work(p['work'])}."
    else:
        en, ml = f"{en_w}: no work is recorded for {who}.", f"{ml_w} {'നിങ്ങളുടെ' if you else p['name'] + ' ചെയ്ത'} പണി ഒന്നും രേഖപ്പെടുത്തിയിട്ടില്ല."
    if p["last_active"] and not you:
        en += f" Last active {when(p['last_active'], today)}."
    days = Counter(_day(r.created_at) for r in rows)

    def line(r: StaffActivityLog) -> str:
        after = ((r.details or {}).get("after") or {}) if isinstance(r.details, dict) else {}
        q = after.get("counted_qty", after.get("qty"))
        return f"{_DID.get(r.action_type, 'Work')}{f': {R.num(q)}' if q is not None else ''}"

    n_days = (b - a).days + 1
    return {
        "title": "Your work" if you else p["name"], "period": R._span(a, b), "say": {"en": en, "ml": ml},
        "metrics": [R._metric(R_WORDS[k], n) for k, n in sorted(p["work"].items(), key=lambda x: -x[1])[:3] if k in R_WORDS] or [R._metric("Work done", 0, tone="warn")],
        "trend": {"title": "Work each day", "kind": "count", "points": [{"label": (a + timedelta(days=i)).strftime("%d %b"), "value": days.get(a + timedelta(days=i), 0)} for i in range(n_days)]} if rows and 1 < n_days <= 62 else None,
        "rows": [
            {"id": str(r.id), "title": r.item_name or _DID.get(r.action_type, "Work"), "sub": line(r) if r.item_name else (str((r.details or {}).get("human_id") or "") or None), "text": when(r.created_at, today), "value": 1, "kind": "count",
             **({"to": f"/catalog/item/{r.item_id}"} if r.item_id else {})}
            for r in rows[:20]
        ],
        "rows_title": "Latest" if rows else None, "more": max(0, len(rows) - 20), "action": {"label": "Open activity", "to": "/home/activity"} if team else None,
    }


R_WORDS = {"counts": "Counts", "deliveries": "Deliveries", "stock_changes": "Stock changes", "checklists": "Checklists", "bills": "Bills", "items": "New items"}


async def alerts(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    """The asker's own alerts, so nobody hears of one that was not meant for them."""
    key, a, b, _, _ = R.resolve_period(args, today, "week")
    n = AppNotification
    rows = (await ctx.db.execute(
        select(n).where(n.business_id == R._bid(ctx), n.user_id == uuid.UUID(ctx.user_id), n.created_at >= day_start_utc(a), n.created_at <= day_end_utc(b), n.kind.in_(list(_ALERT))).order_by(n.created_at.desc()).limit(500)
    )).scalars().all()
    kinds = Counter(_ALERT[r.kind] for r in rows)
    unread = sum(r.read_at is None for r in rows)
    first = next((r for r in rows if r.kind != "low_stock"), rows[0] if rows else None)
    if first is None:
        en, ml = f"{R._EN_PERIOD[key]}: no alerts.", f"{R._ML_PERIOD[key]} അലേർട്ട് ഒന്നും ഇല്ല."
    else:
        en = f"{R._EN_PERIOD[key]} {len(rows)} {'alert' if len(rows) == 1 else 'alerts'}{f', {unread} not read' if unread else ''}. Latest: {first.title}, {when(first.created_at, today)}."
        ml = f"{R._ML_PERIOD[key]} {len(rows)} അലേർട്ട്{f', {unread} എണ്ണം വായിച്ചിട്ടില്ല' if unread else ''}. അവസാനത്തേത്: {first.title}."
    order = sorted(rows, key=lambda r: r.kind == "low_stock")  # what went wrong before what is only low
    return {
        "title": "Alerts", "period": R._span(a, b), "say": {"en": en, "ml": ml},
        "metrics": [R._metric("Alerts", len(rows)), R._metric("Not read", unread, tone="warn" if unread else "good"), R._metric("Sold or missing", kinds.get("Sold or missing", 0), tone="bad" if kinds.get("Sold or missing") else None)],
        "bars": {"title": "What they are about", "tab": "Kinds", "kind": "count", "total": len(rows), "chart": "pie" if len(kinds) > 1 else None, "items": [{"label": k, "value": v} for k, v in kinds.most_common()]} if rows else None,
        "rows": [{"id": str(r.id), "title": r.title, "sub": (r.body or "").split("\n")[0], "text": when(r.created_at, today), "value": 1, "kind": "count", "tone": "bad" if r.priority in ("critical", "high") and r.kind != "low_stock" else "info", **({"to": r.action_route} if r.action_route else {})} for r in order[:20]],
        "rows_title": "Alerts" if rows else None, "more": max(0, len(rows) - 20), "open": "rows" if rows else None, "action": {"label": "Open alerts", "to": "/notifications"},
    }


async def status(ctx: ToolContext, args: dict[str, Any], today: date) -> dict[str, Any]:
    """One look at the shop: buying, stock, deliveries, what is gone, and people."""
    key, a, b, _, _ = R.resolve_period(args, today, "today")
    f = await day_facts(ctx.db, R._bid(ctx), a, b)
    en_w, ml_w = R._EN_PERIOD[key], R._ML_PERIOD[key]
    if not f["any_stock"]:
        return {"title": "Shop status", "period": R._span(a, b), "say": {"en": "There is no stock in the app yet. Add a purchase or opening stock first.", "ml": "ആപ്പിൽ സ്റ്റോക്ക് ഒന്നും ഇല്ല. ആദ്യം പർച്ചേസ് ചേർക്കൂ."}, "metrics": [], "rows": []}
    money = not should_redact_financials(ctx.role) and (ctx.role == "owner" or bool(ctx.permissions.get("reports_access")))
    deals, spend = await R._totals(ctx, a, b) if money else (f["bills"], 0.0)
    sold, low, people = f["sold"], f["low"], f["people"] if may_see_team(ctx) else []
    top = f" Most: {sold[0]['name']}, {R.amount(sold[0]['sold'], sold[0]['unit'])} sold or missing." if sold else ""
    en = f"{en_w}: {f'bought for {R.inr(spend)}' if money and deals else 'nothing bought' if not deals else f"{deals} {'bill' if deals == 1 else 'bills'}"}, {f['counted']} {'item' if f['counted'] == 1 else 'items'} counted, {len(f['received'])} {'delivery' if len(f['received']) == 1 else 'deliveries'} received, {low['count']} low.{top}"
    ml = f"{ml_w}: {f'{R.num(round(spend))} രൂപയ്ക്ക് വാങ്ങി' if money and deals else 'ഒന്നും വാങ്ങിയിട്ടില്ല' if not deals else f'{deals} ബില്ല്'}, {f['counted']} ഐറ്റം എണ്ണി, {len(f['received'])} ഡെലിവറി വന്നു, {low['count']} ഐറ്റം കുറവ്."

    def row(rid: str, title: str, value: float, sub: str | None = None, tone: str | None = None, to: str | None = None) -> dict[str, Any]:
        return {"id": rid, "title": title, "value": value, "kind": "count", **({"sub": sub} if sub else {}), **({"tone": tone} if tone else {}), **({"to": to} if to else {})}

    span = f"from={a.isoformat()}&to={b.isoformat()}"
    rows = [
        row("sold", "Items sold or missing", len(sold), ", ".join(r["name"] for r in sold[:2]) or None, "warn" if sold else None, f"/reports?tab=stock&{span}" if money else "/stock"),
        row("low", "Low items", low["count"], ", ".join(i["name"] for i in low["items"][:2]) or None, "warn" if low["count"] else None, "/stock"),
        row("received", "Deliveries received", len(f["received"]), ", ".join(f["received"][:2]) or None),
        row("left", "Not counted", f["not_counted"], None, "warn" if f["not_counted"] else None, "/stock"),
        *([row("people", "People who worked", len(people), ", ".join(p["name"] for p in people[:3]) or None)] if may_see_team(ctx) else []),
        *([row("items", "New items", len(f["new_items"]), ", ".join(f["new_items"][:2]))] if f["new_items"] else []),
    ]
    return {
        "title": "Shop status", "period": R._span(a, b), "say": {"en": en, "ml": ml},
        "metrics": [R._metric("Bought", spend, "money") if money else R._metric("Bills", deals), R._metric("Counted", f["counted"]), R._metric("Received", len(f["received"]))],
        "rows": rows, "rows_title": "Shop", "open": "rows",
        "trend": {"title": "Spend over time", "kind": "money", "points": await R._by_day(ctx, a, b)} if money and deals and a != b else None,
        "action": {"label": "Open full report", "to": f"/reports?{span}"} if money else {"label": "Open Stock", "to": "/stock"},
    }
