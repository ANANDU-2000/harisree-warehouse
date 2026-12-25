"""Changes other than a purchase or a new item: supplier, broker, category, edit an item, receive, damage, pay, edit or cancel a bill.

One form for all of them (web: ChangeCard.tsx), used by the chat, the live talk and connected AI tools. ``build`` matches names, shows old
and new, and says what is missing; ``save`` builds once more, so nothing that changed meanwhile slips through, then calls the same code as
the app's own pages. Nothing here is saved without a person pressing Save.
"""
from __future__ import annotations

import re
import uuid
from functools import partial
from decimal import Decimal, InvalidOperation
from typing import Any, Awaitable, Callable

from fastapi import HTTPException
from pydantic import ValidationError
from rapidfuzz import fuzz
from sqlalchemy import func, select

from app.models import Broker, CatalogItem, CategoryType, ItemCategory, TradePurchase
from app.models.contacts import Supplier
from app.services import ai_risk
from app.services.must_have import missing
from app.services import learned_words
from app.services.name_match import find
from app.services.staff_view import should_redact_financials
from app.services.tool_registry import Tool, ToolContext, ToolError

MANAGERS = frozenset({"owner", "admin", "manager", "super_admin"})
OWNERS = frozenset({"owner", "super_admin"})
NOT_OWNER = frozenset({"admin", "manager", "staff"})
ALIKE = 86  # two names this close are asked about
REASONS = {"torn_bag": "Torn bag", "wet_damage": "Wet", "wrong_item": "Wrong item", "short_weight": "Short weight", "other": "Other"}
GST = re.compile(r"\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]")
DONE = ("stock_committed",)
CHECKED = ("stock_committed", "partial", "staff_verified")


class Form:
    """What the screen draws. ``values`` is all that is sent back."""

    def __init__(self, action: str, title: str, values: dict[str, Any]) -> None:
        self.action, self.title, self.values = action, title, values
        self.fields: list[dict[str, Any]] = []
        self.issues: list[dict[str, str]] = []
        self.facts: list[list[str]] = []
        self.warning = ""
        self.open: dict[str, str] | None = None
        self.ask_new = False

    def field(self, key: str, label: str, kind: str = "text", *, was: Any = None, need: str = "", options: list[list[str]] | None = None, hint: str = "", title: str = "") -> None:
        v = self.values.get(key)
        if need and v in (None, ""):
            self.issue(key, need)
        self.fields.append({"key": key, "label": label, "kind": kind, "value": v, "was": was, "options": options, "hint": hint, "title": title})

    def issue(self, key: str, message: str) -> None:
        if not any(i["field"] == key for i in self.issues):
            self.issues.append({"field": key, "message": message})

    def out(self) -> dict[str, Any]:
        return {
            "action": self.action, "title": self.title, "values": self.values, "fields": self.fields, "facts": self.facts, "issues": self.issues,
            "warning": self.warning, "open": self.open, "ask_new": self.ask_new, "ready": not self.issues and self.open is None,
        }


def _bid(ctx: ToolContext) -> uuid.UUID:
    return uuid.UUID(ctx.business_id)


def _s(v: Any, n: int = 200) -> str:
    return re.sub(r"\s+", " ", str(v if v is not None else "")).strip()[:n]


def _dec(v: Any) -> Decimal | None:
    """A number as people write it, or None. Never a bool, never NaN."""
    if v in (None, "") or isinstance(v, bool):
        return None
    try:
        d = Decimal(re.sub(r"(?i)rs\.?|inr|₹|,|\s", "", str(v)))
    except InvalidOperation:
        return None
    return d if d.is_finite() and abs(d) < Decimal("1e9") else None


def _n(v: Any) -> float | None:
    return None if v is None else float(v)


def _g(v: Any) -> str:
    return f"{float(v or 0):.3f}".rstrip("0").rstrip(".")


def _rs(v: Any) -> str:
    s = f"{float(v or 0):.2f}"
    whole, dec = s.split(".")
    neg, whole = whole.startswith("-"), whole.lstrip("-")
    head, tail = whole[:-3], whole[-3:]
    head = re.sub(r"(?<=\d)(?=(\d\d)+$)", ",", head)
    return ("-" if neg else "") + "₹" + (f"{head},{tail}" if head else tail) + ("" if dec == "00" else f".{dec}")


def _uuid(v: Any) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(v))
    except (ValueError, TypeError):
        return None


def _number(f: Form, key: str, *, zero: bool = False) -> Decimal | None:
    """Reads a number of the form and keeps it as one; says so when it is not usable."""
    raw = f.values.get(key)
    if raw in (None, ""):
        f.values[key] = None
        return None
    d = _dec(raw)
    if d is None or d < 0 or (d == 0 and not zero):
        f.issue(key, "Enter a number" + ("" if zero else " above 0"))
        return None
    f.values[key] = _n(d)
    return d


# ---------------------------------------------------------------- finding things

async def _match(ctx: ToolContext, f: Form, key: str, model: Any, what: str, *where: Any) -> Any | None:
    """The one row meant by values[key] (and values[key + '_id']); otherwise an issue with the names to pick from."""
    ident, ref = _uuid(f.values.get(f"{key}_id")), _s(f.values.get(key))
    rows = (await ctx.db.execute(select(model.id, model.name).where(*where).order_by(model.name).limit(5000))).all()
    hit = next((r for r in rows if ident is not None and r.id == ident), None)
    if hit is None and ref:
        same = [r for r in rows if r.name.strip().lower() == ref.lower()]
        hit = same[0] if len(same) == 1 else None
    if hit is None:
        f.values[f"{key}_id"] = None
        if not ref:
            f.issue(key, f"Which {what}?")
            return None
        got = find(ref, [(r.id, r.name) for r in rows], 6)
        taught = await learned_words.meant(ctx.db, _bid(ctx), what, ref) if what in ("item", "supplier", "broker") else []
        near = [r for r in rows if r.id in taught] or [r for i, _n in (got.full or got.near) for r in rows if r.id == i]
        # shown and read back before anything is saved
        if len(near) == 1 and (taught or len(got.full) == 1):
            hit = near[0]
    if hit is None:
        f.issue(key, f"No {what} called {ref}." if not near else f"Which {what} is it?")
        f.values[f"{key}_picks"] = [[str(r.id), r.name] for r in near[:6]]
        return None
    f.values[key], f.values[f"{key}_id"] = hit.name, str(hit.id)
    f.values.pop(f"{key}_picks", None)
    return hit


async def _bill(ctx: ToolContext, f: Form, allowed: Callable[[TradePurchase], bool]) -> TradePurchase | None:
    """The bill by its number, or the only one of a supplier that this change fits."""
    from app.services import trade_purchase_service as tps

    ident, ref = _uuid(f.values.get("bill_id")) or _uuid(f.values.get("bill")), _s(f.values.get("bill"), 80)
    T = TradePurchase
    base = [T.business_id == _bid(ctx), T.status != "deleted"]
    f.values.pop("bill_picks", None)
    row_id = ident and (await ctx.db.execute(select(T.id).where(T.id == ident, *base))).scalar_one_or_none()
    if row_id is None and ref:
        row_id = (await ctx.db.execute(select(T.id).where(func.lower(T.human_id) == ref.lower(), *base))).scalar_one_or_none()
    if row_id is None:
        f.values["bill_id"] = None
        if not ref:
            f.issue("bill", "Which bill? Give its number or the supplier.")
            return None
        rows = (await ctx.db.execute(
            select(T, Supplier.name).join(Supplier, Supplier.id == T.supplier_id).where(*base, *[Supplier.name.ilike(f"%{w}%") for w in ref.replace("%", "").replace("_", "").split()])
            .order_by(T.purchase_date.desc(), T.created_at.desc()).limit(40)
        )).all()
        rows = [(p, n) for p, n in rows if allowed(p)][:6]
        if len(rows) != 1:
            f.issue("bill", "Which bill is it?" if rows else f"No bill found for {ref}.")
            f.values["bill_picks"] = [[str(p.id), f"{p.human_id}, {n}, {p.purchase_date:%d %b}"] for p, n in rows]
            return None
        row_id = rows[0][0].id
    tp = await tps._load_trade_purchase(ctx.db, _bid(ctx), row_id)
    if tp is None:
        f.issue("bill", "This bill is not there any more.")
        return None
    name = (await ctx.db.execute(select(Supplier.name).where(Supplier.id == tp.supplier_id))).scalar_one_or_none() or ""
    f.values["bill"], f.values["bill_id"] = tp.human_id, str(tp.id)
    f.facts += [["Bill", tp.human_id], ["Supplier", name], ["Date", f"{tp.purchase_date:%d %b %Y}"]]
    return tp


def _bill_field(f: Form) -> None:
    picks = f.values.get("bill_picks")
    f.field("bill", "Bill number or supplier", "pick" if picks else "text", options=picks)


def _line(f: Form, tp: TradePurchase) -> Any | None:
    """The line of the bill that is meant: by id, by name, or the only one."""
    lines = list(tp.lines)
    ident, ref = _uuid(f.values.get("item_id")), _s(f.values.get("item")).lower()
    hits = [x for x in lines if ident and x.id == ident] or [x for x in lines if ref and x.item_name.lower() == ref] or [x for x in lines if ref and all(w in x.item_name.lower() for w in ref.split())] or (lines if len(lines) == 1 and not ref else [])
    opts = [[str(x.id), x.item_name] for x in lines]
    if len(hits) != 1:
        f.values["item_id"] = None
        f.issue("item", "Which item of this bill?")
        f.field("item", "Item", "pick", options=opts)
        return None
    f.values["item"], f.values["item_id"] = hits[0].item_name, str(hits[0].id)
    if len(lines) > 1:
        f.field("item", "Item", "pick", options=opts)
    else:
        f.facts.append(["Item", hits[0].item_name])
    return hits[0]


async def _new_name(ctx: ToolContext, f: Form, model: Any, what: str, *where: Any) -> None:
    """A new name must not be there already; one that is nearly the same is asked about."""
    name = _s(f.values.get("name"), 255)
    f.values["name"] = name or None
    if not name:
        return
    names = [n for (n,) in (await ctx.db.execute(select(model.name).where(*where).limit(5000))).all()]
    flat = lambda t: re.sub(r"[^\w]+", " ", t.lower()).strip()  # noqa: E731
    same = next((n for n in names if flat(n) == flat(name)), None)
    if same:
        f.issue("name", f"{same} is already there.")
        return
    near = max(names, key=lambda n: fuzz.token_sort_ratio(flat(n), flat(name)), default=None)
    if near and fuzz.token_sort_ratio(flat(near), flat(name)) >= ALIKE and not f.values.get("is_new"):
        f.issue("name", f"Is it the same as {near}?")
        f.ask_new = True


def _phone(f: Form) -> None:
    raw = _s(f.values.get("phone"), 40)
    digits = re.sub(r"\D", "", raw)
    f.values["phone"] = digits or None
    if raw and not 10 <= len(digits) <= 15:
        f.issue("phone", "A phone number has 10 digits.")


# ---------------------------------------------------------------- supplier, broker, category

async def _supplier(ctx: ToolContext, v: dict[str, Any]) -> Form:
    f = Form("create_supplier", "New supplier", v)
    await _new_name(ctx, f, Supplier, "supplier", Supplier.business_id == _bid(ctx))
    v["place"], v["address"] = _s(v.get("place"), 120) or None, _s(v.get("address"), 400) or None
    _phone(f)
    if v.get("phone"):
        other = (await ctx.db.execute(select(Supplier.name).where(Supplier.business_id == _bid(ctx), Supplier.phone.like(f"%{v['phone'][-10:]}")).limit(1))).scalar_one_or_none()
        if other:
            f.warning = f"{other} has the same phone number."
    v["gst"] = re.sub(r"\s", "", str(v.get("gst") or "")).upper() or None
    if v["gst"] and not GST.fullmatch(v["gst"]):
        f.issue("gst", "This GST number is not complete.")
    if _s(v.get("broker")) or v.get("broker_id"):
        await _match(ctx, f, "broker", Broker, "broker", Broker.business_id == _bid(ctx))
    f.field("name", "Name", need="What is the supplier's name?")
    f.field("place", "Place", need="Which place?")
    f.field("phone", "Phone", "phone")
    f.field("gst", "GST number")
    f.field("address", "Address")
    f.field("broker", "Broker", "pick" if v.get("broker_picks") else "text", options=v.get("broker_picks"))
    return f


async def _save_supplier(ctx: ToolContext, v: dict[str, Any]) -> dict[str, Any]:
    from app.routers.contacts import SupplierCreate, create_supplier

    out = await create_supplier(_bid(ctx), ctx.membership, ctx.db, SupplierCreate(name=v["name"], location=v["place"], phone=v.get("phone"), gst_number=v.get("gst"), address=v.get("address"), broker_id=_uuid(v.get("broker_id"))))
    return {"id": str(out.id), "to": f"/contacts/supplier/{out.id}", "note": f"Supplier {out.name} is saved."}


async def _broker(ctx: ToolContext, v: dict[str, Any]) -> Form:
    f = Form("create_broker", "New broker", v)
    await _new_name(ctx, f, Broker, "broker", Broker.business_id == _bid(ctx))
    v["place"] = _s(v.get("place"), 120) or None
    _phone(f)
    v["commission_type"] = "flat" if _s(v.get("commission_type")).lower() in ("flat", "fixed", "rupees") else "percent"
    c = _number(f, "commission", zero=True)
    if c is not None and v["commission_type"] == "percent" and c > 100:
        f.issue("commission", "A percent cannot be more than 100.")
    f.field("name", "Name", need="What is the broker's name?")
    f.field("place", "Place")
    f.field("phone", "Phone", "phone")
    f.field("commission", "Commission", "number")
    f.field("commission_type", "Commission is", "select", options=[["percent", "Percent"], ["flat", "Fixed rupees"]])
    return f


async def _save_broker(ctx: ToolContext, v: dict[str, Any]) -> dict[str, Any]:
    from app.routers.contacts import BrokerCreate, create_broker

    out = await create_broker(_bid(ctx), ctx.membership, ctx.db, BrokerCreate(name=v["name"], location=v.get("place"), phone=v.get("phone"), commission_type=v["commission_type"], commission_value=v.get("commission")))
    return {"id": str(out.id), "to": f"/contacts/broker/{out.id}", "note": f"Broker {out.name} is saved."}


async def _someone(ctx: ToolContext, v: dict[str, Any], what: str) -> Form:
    """A supplier or broker that is there already: phone, place, GST, commission, payment days, name. Old is shown beside new."""
    broker = what == "broker"
    model: Any = Broker if broker else Supplier
    f = Form(f"edit_{what}", f"Change {what}", v)
    if v.get("name") and not v.get(what):  # "name" is the one that is meant, "new_name" what it becomes
        v[what] = v["name"]
    v.pop("name", None)
    hit = await _match(ctx, f, what, model, what, model.business_id == _bid(ctx))
    if hit is None:
        f.field(what, what.title(), "pick" if v.get(f"{what}_picks") else "text", options=v.get(f"{what}_picks"))
        return f
    row = (await ctx.db.execute(select(model).where(model.id == hit.id))).scalar_one()
    f.facts.append([what.title(), row.name])
    old: dict[str, Any] = {"new_name": row.name, "phone": row.phone, "place": row.location, "payment_days": row.default_payment_days, "discount": _n(row.default_discount)}
    if broker:
        old |= {"commission": _n(row.commission_value), "commission_type": row.commission_type or "percent"}
    else:
        old |= {"gst": row.gst_number, "address": row.address}
    v["new_name"], v["place"] = _s(v.get("new_name"), 255) or None, _s(v.get("place"), 120) or None
    if v["new_name"] and v["new_name"].lower() != row.name.lower():
        same = (await ctx.db.execute(select(model.name).where(model.business_id == _bid(ctx), model.id != row.id, func.lower(model.name) == v["new_name"].lower()).limit(1))).scalar_one_or_none()
        if same:
            f.issue("new_name", f"{same} is already there.")
    _phone(f)
    if v.get("phone"):
        other = (await ctx.db.execute(select(model.name).where(model.business_id == _bid(ctx), model.id != row.id, model.phone.like(f"%{v['phone'][-10:]}")).limit(1))).scalar_one_or_none()
        if other:
            f.warning = f"{other} has the same phone number."
    days = _number(f, "payment_days", zero=True)
    if days is not None and (days > 365 or days != int(days)):
        f.issue("payment_days", "Payment days must be a whole number up to 365.")
    elif days is not None:
        v["payment_days"] = int(days)
    disc = _number(f, "discount", zero=True)
    if disc is not None and disc >= 100:
        f.issue("discount", "The discount is in percent.")
    f.field("phone", "Phone", "phone", was=old["phone"])
    f.field("place", "Place", was=old["place"])
    if broker:
        c = _number(f, "commission", zero=True)
        t = _s(v.get("commission_type")).lower()
        v["commission_type"] = ("flat" if t in ("flat", "fixed", "rupees") else "percent") if t else None
        if c is not None and (v["commission_type"] or old["commission_type"]) == "percent" and c > 100:
            f.issue("commission", "A percent cannot be more than 100.")
        f.field("commission", "Commission", "number", was=old["commission"])
        f.field("commission_type", "Commission is", "select", was=old["commission_type"], options=[["percent", "Percent"], ["flat", "Fixed rupees"]])
    else:
        v["gst"] = re.sub(r"\s", "", str(v.get("gst") or "")).upper() or None
        if v["gst"] and not GST.fullmatch(v["gst"]):
            f.issue("gst", "This GST number is not complete.")
        v["address"] = _s(v.get("address"), 400) or None
        f.field("gst", "GST number", was=old["gst"])
        f.field("address", "Address", was=old["address"])
    f.field("payment_days", "Payment days", "number", was=old["payment_days"])
    f.field("discount", "Discount %", "number", was=old["discount"])
    f.field("new_name", "New name", was=old["new_name"])
    if not f.issues and not any(v.get(k) not in (None, "") and v.get(k) != old[k] for k in old):
        f.issue("phone", "What should change?")
    return f


async def _edit_supplier(ctx: ToolContext, v: dict[str, Any]) -> Form:
    return await _someone(ctx, v, "supplier")


async def _edit_broker(ctx: ToolContext, v: dict[str, Any]) -> Form:
    return await _someone(ctx, v, "broker")


_COLUMN = {"new_name": "name", "phone": "phone", "place": "location", "gst": "gst_number", "address": "address", "payment_days": "default_payment_days", "discount": "default_discount", "commission": "commission_value", "commission_type": "commission_type"}


async def _save_edit_supplier(ctx: ToolContext, v: dict[str, Any]) -> dict[str, Any]:
    from app.routers.contacts import SupplierUpdate, update_supplier

    data = {_COLUMN[k]: v[k] for k in ("new_name", "phone", "place", "gst", "address", "payment_days", "discount") if v.get(k) not in (None, "")}
    out = await update_supplier(_bid(ctx), uuid.UUID(v["supplier_id"]), ctx.membership, ctx.db, SupplierUpdate(**data))
    return {"id": str(out.id), "to": f"/contacts/supplier/{out.id}", "note": f"Supplier {out.name} is changed."}


async def _save_edit_broker(ctx: ToolContext, v: dict[str, Any]) -> dict[str, Any]:
    from app.routers.contacts import BrokerUpdate, update_broker

    data = {_COLUMN[k]: v[k] for k in ("new_name", "phone", "place", "payment_days", "discount", "commission", "commission_type") if v.get(k) not in (None, "")}
    out = await update_broker(_bid(ctx), uuid.UUID(v["broker_id"]), ctx.membership, ctx.db, BrokerUpdate(**data))
    return {"id": str(out.id), "to": f"/contacts/broker/{out.id}", "note": f"Broker {out.name} is changed."}


async def _category(ctx: ToolContext, v: dict[str, Any]) -> Form:
    f = Form("create_category", "New category", v)
    await _new_name(ctx, f, ItemCategory, "category", ItemCategory.business_id == _bid(ctx))
    f.field("name", "Name", need="What is the category called?")
    return f


async def _save_category(ctx: ToolContext, v: dict[str, Any]) -> dict[str, Any]:
    from app.routers.catalog import ItemCategoryCreate, create_item_category

    out = await create_item_category(_bid(ctx), ctx.membership, ctx.db, ItemCategoryCreate(name=v["name"]))
    return {"id": str(out.id), "note": f"Category {out.name} is saved."}


async def _subcategory(ctx: ToolContext, v: dict[str, Any]) -> Form:
    f = Form("create_subcategory", "New subcategory", v)
    cat = await _match(ctx, f, "category", ItemCategory, "category", ItemCategory.business_id == _bid(ctx))
    if cat is not None:
        await _new_name(ctx, f, CategoryType, "subcategory", CategoryType.category_id == cat.id)
    cats = (await ctx.db.execute(select(ItemCategory.id, ItemCategory.name).where(ItemCategory.business_id == _bid(ctx)).order_by(ItemCategory.name))).all()
    f.field("category", "Category", "pick", options=[[str(i), n] for i, n in cats])
    f.field("name", "Name", need="What is the subcategory called?")
    return f


async def _save_subcategory(ctx: ToolContext, v: dict[str, Any]) -> dict[str, Any]:
    from app.routers.catalog import CategoryTypeCreate, create_category_type

    out = await create_category_type(_bid(ctx), uuid.UUID(v["category_id"]), ctx.membership, ctx.db, CategoryTypeCreate(name=v["name"]))
    return {"id": str(out.id), "note": f"Subcategory {out.name} is saved under {v['category']}."}


# ---------------------------------------------------------------- edit an item

async def _item(ctx: ToolContext, v: dict[str, Any]) -> Form:
    f = Form("edit_item", "Change an item", v)
    money = not should_redact_financials(ctx.role)
    hit = await _match(ctx, f, "item", CatalogItem, "item", CatalogItem.business_id == _bid(ctx), CatalogItem.deleted_at.is_(None))
    if hit is None:
        f.field("item", "Item", "pick" if v.get("item_picks") else "text", options=v.get("item_picks"))
        return f
    it = (await ctx.db.execute(select(CatalogItem).where(CatalogItem.id == hit.id))).scalar_one()
    types = (await ctx.db.execute(select(CategoryType.id, CategoryType.name, ItemCategory.name).join(ItemCategory, ItemCategory.id == CategoryType.category_id).where(ItemCategory.business_id == _bid(ctx)).order_by(CategoryType.name, ItemCategory.name))).all()
    label = lambda n, c: n if n.lower() != "general" else f"{n} ({c})"  # noqa: E731
    old = {"reorder": _n(it.reorder_level), "rack": it.rack_location, "hsn": it.hsn_code, "type": next((label(n, c) for i, n, c in types if i == it.type_id), None)}
    if money:
        old["sell"] = _n(it.default_selling_cost)
    f.facts.append(["Item", it.name])
    unit = it.stock_unit or it.default_unit or "unit"
    if money:
        s = _number(f, "sell")
        if s is not None and _s(v.pop("sell_basis", "")).lower().replace("per_", "") == "kg" and it.default_unit == "bag" and it.default_kg_per_bag:
            v["sell"] = _n(round(s * Decimal(it.default_kg_per_bag), 2))
        if v.get("sell") and it.default_landing_cost and Decimal(str(v["sell"])) < Decimal(it.default_landing_cost):
            f.warning = f"This is below the purchase rate, {_rs(it.default_landing_cost)}."
    else:
        v.pop("sell", None)
    v.pop("sell_basis", None)
    _number(f, "reorder", zero=True)
    v["rack"], v["hsn"] = _s(v.get("rack"), 100) or None, _s(v.get("hsn"), 32) or None
    if v["hsn"] and not re.fullmatch(r"\d{4,8}", v["hsn"]):
        f.issue("hsn", "An HSN code has 4 to 8 digits.")
    tid, tref = _uuid(v.get("type_id")), _s(v.get("type")).lower()
    if tid or tref:
        got = [t for t in types if t[0] == tid] or [t for t in types if tref in (t[1].lower(), label(t[1], t[2]).lower())] or [t for t in types if tref and tref in t[1].lower()]
        if len(got) == 1:
            v["type_id"], v["type"] = str(got[0][0]), label(got[0][1], got[0][2])
        else:
            v["type_id"] = None
            f.issue("type", "Which subcategory?")
    if money:
        f.field("sell", "Selling rate", "money", was=old["sell"], hint=f"a {unit}")
    f.field("reorder", f"Reorder level, {unit}", "number", was=old["reorder"])
    f.field("rack", "Rack", was=old["rack"])
    f.field("hsn", "HSN", was=old["hsn"])
    f.field("type", "Subcategory", "pick", was=old["type"], options=[[str(i), label(n, c)] for i, n, c in types])
    if not f.issues and not any(v.get(k) not in (None, "") and v.get(k) != old[k] for k in old):
        f.issue("reorder", "Nothing is changed yet.")
    return f


async def _save_item(ctx: ToolContext, v: dict[str, Any]) -> dict[str, Any]:
    from app.routers.catalog import CatalogItemUpdate, update_catalog_item

    data: dict[str, Any] = {}
    for key, col in (("sell", "default_selling_cost"), ("reorder", "reorder_level"), ("hsn", "hsn_code")):
        if v.get(key) not in (None, ""):
            data[col] = v[key]
    if v.get("type_id"):
        cat = (await ctx.db.execute(select(CategoryType.category_id).where(CategoryType.id == uuid.UUID(v["type_id"])))).scalar_one()
        data |= {"type_id": v["type_id"], "category_id": cat}
    iid = uuid.UUID(v["item_id"])
    if v.get("rack"):
        it = (await ctx.db.execute(select(CatalogItem).where(CatalogItem.id == iid, CatalogItem.business_id == _bid(ctx)))).scalar_one()
        it.rack_location = v["rack"]
        if not data:
            await ctx.db.commit()
    if data:
        await update_catalog_item(_bid(ctx), iid, ctx.membership, ctx.db, CatalogItemUpdate(**data))
    return {"id": str(iid), "to": f"/catalog/item/{iid}", "note": f"{v['item']} is changed."}


# ---------------------------------------------------------------- goods: receive, damage

def _open_bill(p: TradePurchase) -> bool:
    return (p.status or "") not in ("cancelled", "draft") and (p.delivery_status or "") not in DONE


async def _receive(ctx: ToolContext, v: dict[str, Any]) -> Form:
    from app.services.purchase_receive import receive_check

    f = Form("receive_goods", "Receive goods", v)
    tp = await _bill(ctx, f, _open_bill)
    if tp is None:
        _bill_field(f)
        return f
    if not _open_bill(tp):
        f.issue("bill", "This bill is already received." if tp.delivery_status in DONE else "This bill cannot be received.")
        return f
    said = v.pop("lines", None)
    for ln in said if isinstance(said, list) else []:
        if not isinstance(ln, dict):
            continue
        ref = _s(ln.get("item")).lower()
        hits = list(tp.lines) if not ref and len(tp.lines) == 1 else [x for x in tp.lines if x.item_name.lower() == ref] or [x for x in tp.lines if ref and all(w in x.item_name.lower() for w in ref.split())]
        if len(hits) == 1:
            v[f"got:{hits[0].id}"], v[f"bad:{hits[0].id}"] = ln.get("received"), ln.get("damaged")
        else:
            f.issue("bill", f"{_s(ln.get('item'), 60) or 'One item'} is not on this bill.")
    everything = bool(v.pop("all_received", False))
    short = []
    for x in tp.lines:
        got, bad = f"got:{x.id}", f"bad:{x.id}"
        if everything and v.get(got) in (None, ""):
            v[got] = _n(x.qty)
        n = _number(f, got, zero=True)
        d = _number(f, bad, zero=True)
        if n is not None and d is not None and d > n:
            f.issue(bad, "More damaged than received.")
        if n is not None and n < Decimal(x.qty or 0):
            short.append(f"{x.item_name}: {_g(Decimal(x.qty) - n)} {x.unit} short")
        if n is not None and n > Decimal(x.qty or 0) * 2:
            f.issue(got, f"The bill says {_g(x.qty)} {x.unit}.")
        f.field(got, "Received", "number", need="How much was received?", hint=f"Bill: {_g(x.qty)} {x.unit}", title=x.item_name)
        f.field(bad, "Damaged", "number")
    f.warning = ". ".join(short[:4])
    check = await receive_check(ctx.db, _bid(ctx), tp.id)
    if check is not None and (check.counts or check.quick_adds):
        f.open = {"to": f"/purchase/receive/{tp.id}", "label": "Open the Receive page", "why": "Some of these goods were already counted or added. The Receive page asks about it."}
    return f


async def _save_receive(ctx: ToolContext, v: dict[str, Any]) -> dict[str, Any]:
    from app.routers.trade_purchases import receive_trade_purchase
    from app.schemas.trade_purchases import TradePurchaseReceiveIn

    lines = [{"line_id": k[4:], "received_qty": str(v[k]), "damaged_qty": str(v.get(f"bad:{k[4:]}") or 0), "return_qty": "0"} for k in v if k.startswith("got:")]
    out = await receive_trade_purchase(_bid(ctx), uuid.UUID(v["bill_id"]), TradePurchaseReceiveIn(lines=lines), ctx.user, ctx.db, ctx.membership)
    done = _get(out, "delivery_status") in DONE
    return {"id": v["bill_id"], "to": f"/purchase/detail/{v['bill_id']}", "note": f"{v['bill']} is received and added to stock." if done else f"{v['bill']} is checked. The owner confirms the short quantity."}


def _get(out: Any, key: str) -> Any:
    if hasattr(out, "body"):  # a redacted answer for staff
        import json

        return json.loads(out.body).get(key)
    return out.get(key) if isinstance(out, dict) else getattr(out, key, None)


async def _damage(ctx: ToolContext, v: dict[str, Any]) -> Form:
    f = Form("report_damage", "Damaged goods", v)
    tp = await _bill(ctx, f, lambda p: (p.status or "") not in ("cancelled", "draft"))
    if tp is None:
        _bill_field(f)
        return f
    if (tp.status or "") in ("cancelled", "draft"):
        f.issue("bill", "This bill is cancelled or not finished.")
    x = _line(f, tp)
    q = _number(f, "qty")
    if x is not None:
        most = Decimal(x.received_qty if x.received_qty is not None else x.qty or 0)
        if q is not None and q > most:
            f.issue("qty", f"Only {_g(most)} {x.unit} came.")
        f.facts.append(["Came", f"{_g(most)} {x.unit}"])
    r = _s(v.get("reason")).lower().replace(" ", "_")
    v["reason"] = r if r in REASONS else next((k for k, w in REASONS.items() if r and (r in k or w.lower() in r.replace("_", " "))), "other" if r else None)
    f.field("qty", f"Damaged quantity{f', {x.unit}' if x is not None else ''}", "number", need="How much is damaged?")
    f.field("reason", "Reason", "select", need="What is wrong with it?", options=[[k, w] for k, w in REASONS.items()])
    f.field("notes", "Note")
    return f


async def _save_damage(ctx: ToolContext, v: dict[str, Any]) -> dict[str, Any]:
    from app.models.purchase_damage_report import PurchaseDamageReport as P
    from app.models import TradePurchaseLine
    from app.routers.trade_purchases import create_purchase_damage_report
    from app.schemas.purchase_damage import PurchaseDamageReportIn
    from app.services.create_lock import serialize_create

    x = (await ctx.db.execute(select(TradePurchaseLine).where(TradePurchaseLine.id == uuid.UUID(v["item_id"])))).scalar_one()
    pid, note = uuid.UUID(v["bill_id"]), {"id": v["bill_id"], "to": f"/purchase/detail/{v['bill_id']}", "note": f"Damage is saved: {_g(v['qty'])} {x.unit} {x.item_name}, {v['bill']}."}
    async with serialize_create(ctx.db, f"damage:{pid}"):
        # The same form pressed twice is one report.
        from datetime import datetime, timedelta, timezone

        twin = (await ctx.db.execute(select(P.id).where(P.purchase_id == pid, P.item_name == x.item_name, P.qty_damaged == Decimal(str(v["qty"])), P.reason == v["reason"], P.reported_by_user_id == uuid.UUID(ctx.user_id), P.created_at >= datetime.now(timezone.utc) - timedelta(minutes=2)).limit(1))).scalar_one_or_none()
        if twin is None:
            await create_purchase_damage_report(_bid(ctx), pid, PurchaseDamageReportIn(item_name=x.item_name, qty_damaged=Decimal(str(v["qty"])), catalog_item_id=x.catalog_item_id, unit=x.unit, reason=v["reason"], notes=_s(v.get("notes"), 500) or None), ctx.user, ctx.db, ctx.membership)
    return note


# ---------------------------------------------------------------- bills: pay, edit, cancel

async def _payment(ctx: ToolContext, v: dict[str, Any]) -> Form:
    f = Form("supplier_payment", "Payment to supplier", v)
    owed = lambda p: (p.status or "") not in ("cancelled", "draft") and Decimal(p.total_amount or 0) > Decimal(p.paid_amount or 0)  # noqa: E731
    tp = await _bill(ctx, f, owed)
    if tp is None:
        _bill_field(f)
        return f
    total, paid = Decimal(tp.total_amount or 0), Decimal(tp.paid_amount or 0)
    if v.get("paid_before") is not None and Decimal(str(v["paid_before"])) != paid:
        f.warning = "Another payment was saved meanwhile. Check the balance."
        v["changed"] = True
    v["paid_before"] = _n(paid)
    f.facts += [["Bill total", _rs(total)], ["Paid before", _rs(paid)], ["Balance", _rs(total - paid)]]
    if (tp.status or "") in ("cancelled", "draft"):
        f.issue("bill", "This bill is cancelled or not finished.")
    elif total <= paid:
        f.issue("bill", "This bill is already paid.")
    if v.pop("full", False) and v.get("amount") in (None, ""):
        v["amount"] = _n(total - paid)
    a = _number(f, "amount")
    if a is not None and a > total - paid:
        f.issue("amount", f"More than the balance, {_rs(total - paid)}.")
    f.field("amount", "Paid now", "money", need="How much was paid?", hint="Only written down. No money is sent.")
    return f


async def _save_payment(ctx: ToolContext, v: dict[str, Any]) -> dict[str, Any]:
    from app.routers.trade_purchases import add_trade_purchase_payment
    from app.schemas.trade_purchases import TradePurchasePaymentAdd

    out = await add_trade_purchase_payment(_bid(ctx), uuid.UUID(v["bill_id"]), TradePurchasePaymentAdd(amount=str(v["amount"]), paid_before=str(v["paid_before"])), ctx.user, ctx.db, ctx.membership)
    return {"id": v["bill_id"], "to": f"/purchase/detail/{v['bill_id']}", "note": f"{_rs(v['amount'])} is written for {v['bill']}. Balance {_rs(_get(out, 'remaining'))}."}


def _editable(p: TradePurchase) -> bool:
    return (p.status or "") not in ("cancelled", "deleted") and (p.delivery_status or "") not in CHECKED


async def _edit(ctx: ToolContext, v: dict[str, Any]) -> Form:
    f = Form("edit_purchase", "Change a bill", v)
    tp = await _bill(ctx, f, _editable)
    if tp is None:
        _bill_field(f)
        return f
    if not _editable(tp):
        f.issue("bill", "This bill is cancelled." if tp.status == "cancelled" else "The goods are already received. Undo receiving first.")
        return f
    x = _line(f, tp)
    if x is None:
        return f
    kg = Decimal(x.kg_per_unit or 0)
    old = {"qty": _n(x.qty), "rate": _n(x.landing_cost), "sell": _n(x.selling_rate)}
    for key in ("rate", "sell"):
        n = _number(f, key)
        if n is not None and _s(v.get(f"{key}_basis")).lower().replace("per_", "") == "kg" and x.unit == "bag":
            if kg > 0:
                v[key] = _n(round(n * kg, 2))
            else:
                f.issue(key, "Give the rate per bag.")
        v.pop(f"{key}_basis", None)
        if v.get(key) and old[key] and not 0.2 <= v[key] / old[key] <= 5:
            f.warning = f"The rate was {_rs(old[key])}. Check it again."
    q = _number(f, "qty")
    if q is not None and x.unit in ("bag", "box", "tin", "piece") and q != int(q):
        f.issue("qty", f"A {x.unit} is a whole number.")
    f.field("qty", f"Quantity, {x.unit}", "number", was=old["qty"])
    f.field("rate", "Purchase rate", "money", was=old["rate"], hint=f"a {x.unit}")
    f.field("sell", "Selling rate", "money", was=old["sell"], hint=f"a {x.unit}")
    if not f.issues and not any(v.get(k) is not None and v.get(k) != old[k] for k in old):
        f.issue("qty", "Nothing is changed yet.")
    return f


_HEAD = ("invoice_number", "broker_id", "payment_days", "discount", "commission_percent", "commission_mode", "commission_money", "delivered_rate", "billty_rate", "freight_amount", "freight_type")
_LINE = ("catalog_item_id", "item_name", "qty", "unit", "landing_cost", "purchase_rate", "kg_per_unit", "weight_per_unit", "landing_cost_per_kg", "selling_cost", "selling_rate", "freight_type", "freight_value", "delivered_rate", "billty_rate",
         "box_mode", "items_per_box", "weight_per_item", "kg_per_box", "weight_per_tin", "discount", "tax_percent", "tax_mode", "payment_days", "hsn_code", "item_code", "description")


async def _save_edit(ctx: ToolContext, v: dict[str, Any]) -> dict[str, Any]:
    from app.routers.trade_purchases import update_trade_purchase
    from app.schemas.trade_purchases import TradePurchaseUpdateRequest
    from app.services import trade_purchase_service as tps

    pid = uuid.UUID(v["bill_id"])
    tp = await tps._load_trade_purchase(ctx.db, _bid(ctx), pid)
    keep = lambda row, names: {k: (str(c) if isinstance(c, Decimal) else c) for k in names if (c := getattr(row, k, None)) is not None}  # noqa: E731
    lines = []
    for x in tp.lines:
        ln = keep(x, _LINE)
        if str(x.id) == v["item_id"]:
            if v.get("qty") is not None:
                ln["qty"] = str(v["qty"])
            if v.get("rate") is not None:
                ln["landing_cost"] = ln["purchase_rate"] = str(v["rate"])
                if x.kg_per_unit and x.landing_cost_per_kg is not None:
                    ln["landing_cost_per_kg"] = str(round(Decimal(str(v["rate"])) / Decimal(x.kg_per_unit), 4))
            if v.get("sell") is not None:
                ln["selling_rate"] = ln["selling_cost"] = str(v["sell"])
        lines.append(ln)
    body = TradePurchaseUpdateRequest(purchase_date=tp.purchase_date, supplier_id=tp.supplier_id, status=tp.status if tp.status in ("draft", "saved") else "confirmed", lines=lines, **keep(tp, _HEAD))
    out = await update_trade_purchase(_bid(ctx), pid, body, ctx.user, ctx.db, ctx.membership)
    return {"id": v["bill_id"], "to": f"/purchase/detail/{pid}", "note": f"{v['bill']} is changed. Total {_rs(_get(out, 'total_amount'))}."}


async def _cancel(ctx: ToolContext, v: dict[str, Any]) -> Form:
    f = Form("cancel_purchase", "Cancel a bill", v)
    tp = await _bill(ctx, f, lambda p: (p.status or "") != "cancelled")
    if tp is None:
        _bill_field(f)
        return f
    f.facts.append(["Bill total", _rs(tp.total_amount)])
    if tp.status == "cancelled":
        f.issue("bill", "This bill is already cancelled.")
    if tp.delivery_status in DONE:
        f.warning = "The goods are in stock. Cancelling takes them out of System stock again."
    if Decimal(tp.paid_amount or 0) > 0:
        f.warning = (f.warning + " " if f.warning else "") + f"{_rs(tp.paid_amount)} is already paid on this bill."
    v["reason"] = _s(v.get("reason"), 200) or None
    f.field("reason", "Why?", need="Why is it cancelled?")
    return f


async def _save_cancel(ctx: ToolContext, v: dict[str, Any]) -> dict[str, Any]:
    from app.routers.trade_purchases import cancel_trade_purchase

    await cancel_trade_purchase(_bid(ctx), uuid.UUID(v["bill_id"]), ctx.user, ctx.db, ctx.membership, reason=v["reason"])
    return {"id": v["bill_id"], "to": f"/purchase/detail/{v['bill_id']}", "note": f"{v['bill']} is cancelled."}


# ---------------------------------------------------------------- delete: only what nothing else uses, and only with a tap

async def _delete(ctx: ToolContext, v: dict[str, Any], what: str) -> Form:
    from app.models import CatalogItem, ItemCategory, TradePurchaseLine

    f = Form(f"delete_{what}", f"Delete {what}", v)
    if v.get("name") and not v.get(what):
        v[what] = v["name"]
    v.pop("name", None)
    model: Any = {"item": CatalogItem, "supplier": Supplier, "broker": Broker, "category": ItemCategory}[what]
    hit = await _match(ctx, f, what, model, what, model.business_id == _bid(ctx), *([CatalogItem.deleted_at.is_(None)] if what == "item" else []))
    if hit is None:
        f.field(what, what.title(), "pick" if v.get(f"{what}_picks") else "text", options=v.get(f"{what}_picks"))
        return f
    f.facts.append([what.title(), hit.name])

    async def count(stmt: Any) -> int:
        return int((await ctx.db.execute(stmt)).scalar() or 0)

    if what == "category":
        n = await count(select(func.count(CatalogItem.id)).where(CatalogItem.category_id == hit.id))
        used = f"{n} {'item is' if n == 1 else 'items are'} in it. Move or delete them first." if n else ""
    elif what == "item":
        n = await count(select(func.count(func.distinct(TradePurchaseLine.trade_purchase_id))).where(TradePurchaseLine.catalog_item_id == hit.id))
        used = f"It is on {n} {'bill' if n == 1 else 'bills'}, so it cannot be deleted." if n else ""
        left = await count(select(CatalogItem.current_stock).where(CatalogItem.id == hit.id))
        if left:
            f.facts.append(["System stock", _g(left)])
    else:
        col = TradePurchase.supplier_id if what == "supplier" else TradePurchase.broker_id
        n = await count(select(func.count(TradePurchase.id)).where(TradePurchase.business_id == _bid(ctx), col == hit.id, TradePurchase.status.notin_(("deleted", "cancelled"))))
        used = f"There {'is' if n == 1 else 'are'} {n} {'bill' if n == 1 else 'bills'} with this {what}, so it cannot be deleted." if n else ""
    if used:
        f.issue(what, used)
    else:
        f.warning = "It is removed for everybody. This cannot be undone."
    return f


async def _save_delete(ctx: ToolContext, v: dict[str, Any], what: str) -> dict[str, Any]:
    from app.routers import catalog, contacts

    run = {"item": catalog.delete_catalog_item, "supplier": contacts.delete_supplier, "broker": contacts.delete_broker, "category": catalog.delete_item_category}[what]
    await run(_bid(ctx), uuid.UUID(v[f"{what}_id"]), ctx.membership, None, ctx.db)
    return {"id": v[f"{what}_id"], "to": None, "note": f"{v[what]} is deleted."}


# ---------------------------------------------------------------- tell the owner

TELL_A_DAY = 10


async def _tell(ctx: ToolContext, v: dict[str, Any]) -> Form:
    f = Form("tell_owner", "Message to the owner", v)
    v["message"] = _s(v.get("message"), 300) or None
    if _s(v.get("item")) or v.get("item_id"):
        from app.services.stock_in_hand import in_hand_qty

        item = await _match(ctx, f, "item", CatalogItem, "item", CatalogItem.business_id == _bid(ctx), CatalogItem.deleted_at.is_(None))
        if item is None:
            f.field("item", "Item")
        else:
            row = (await ctx.db.execute(select(CatalogItem.stock_unit, CatalogItem.default_unit).where(CatalogItem.id == item.id))).one()
            f.facts += [["Item", item.name], ["In the app", f"{_g(max(0, await in_hand_qty(ctx.db, _bid(ctx), item.id)))} {row.stock_unit or row.default_unit or ''}".strip()]]
    f.field("message", "Message", "text", need="What should I tell the owner?")
    return f


async def _save_tell(ctx: ToolContext, v: dict[str, Any]) -> dict[str, Any]:
    from datetime import datetime, timezone
    from hashlib import sha256

    from app.models import Membership, User
    from app.models.notification import AppNotification as N
    from app.services.business_time import business_today, day_start_utc
    from app.services.notification_emitter import CATEGORY_STAFF, PRIORITY_HIGH, emit_notification

    me, today, now = uuid.UUID(ctx.user_id), business_today(), datetime.now(timezone.utc)
    mine = [N.business_id == _bid(ctx), N.kind == "staff_message", N.triggered_by_user_id == me, N.created_at >= day_start_utc(today), N.created_at <= now]
    key = "staff_message:" + sha256(f"{me}|{today}|{v.get('item_id')}|{v['message'].lower()}".encode()).hexdigest()[:40]
    sent = set((await ctx.db.execute(select(N.dedupe_key).where(*mine))).scalars())
    if key not in sent and len(sent) >= TELL_A_DAY:
        raise ToolError("not_saved", f"You sent {TELL_A_DAY} messages today. Please call the owner.")
    owners = [u for (u,) in (await ctx.db.execute(select(Membership.user_id).where(Membership.business_id == _bid(ctx), Membership.role == "owner"))).all()]
    who = _s((await ctx.db.execute(select(func.coalesce(User.name, User.username)).where(User.id == me))).scalar_one_or_none(), 60) or "Staff"
    f = await _tell(ctx, dict(v))
    have = next((x for k, x in f.facts if k == "In the app"), None)
    item, text = v.get("item"), v["message"]
    about = "" if not item or item.lower() in text.lower() else f"{item}: "
    await emit_notification(
        ctx.db, business_id=_bid(ctx), user_ids=[u for u in owners if u != me], kind="staff_message", title=f"{who}: {about}{text}"[:200],
        body=f"{item}. In the app: {have}." if have else None, priority=PRIORITY_HIGH, category=CATEGORY_STAFF, dedupe_key=key, triggered_by_user_id=me,
        action_route=f"/catalog/item/{v['item_id']}" if v.get("item_id") else "/notifications", related_item_id=_uuid(v.get("item_id")),
        say={"en": f"{who} says: {about}{text}.", "ml": f"{who} പറയുന്നു: {about}{text}."},
    )
    await ctx.db.commit()
    return {"id": v.get("item_id") or str(me), "to": None, "note": "The owner is told."}


# ---------------------------------------------------------------- one entry for all

Build = Callable[[ToolContext, dict[str, Any]], Awaitable[Form]]
ACTIONS: dict[str, tuple[Build, Callable[[ToolContext, dict[str, Any]], Awaitable[dict[str, Any]]]]] = {
    "create_supplier": (_supplier, _save_supplier), "create_broker": (_broker, _save_broker), "create_category": (_category, _save_category), "create_subcategory": (_subcategory, _save_subcategory),
    "edit_supplier": (_edit_supplier, _save_edit_supplier), "edit_broker": (_edit_broker, _save_edit_broker),
    "edit_item": (_item, _save_item), "receive_goods": (_receive, _save_receive), "report_damage": (_damage, _save_damage),
    "tell_owner": (_tell, _save_tell),
    "supplier_payment": (_payment, _save_payment), "edit_purchase": (_edit, _save_edit), "cancel_purchase": (_cancel, _save_cancel),
    **{f"delete_{w}": (partial(_delete, what=w), partial(_save_delete, what=w)) for w in ("item", "supplier", "broker", "category")},
}


async def build(ctx: ToolContext, action: str, values: dict[str, Any]) -> dict[str, Any]:
    v = {k: x for k, x in (values or {}).items() if not k.endswith("_picks") and k != "changed"}
    lacking = missing(action, v)
    f = await ACTIONS[action][0](ctx, v)
    for key, ask_for in lacking:  # everything that is missing is asked together, also when the bill is not known yet
        if f.issues and not any(k.startswith("got:") for k in v):
            f.issue(key, ask_for)
    card = f.out()
    card["changed"] = bool(card["values"].pop("changed", False))
    return card


def merge(values: dict[str, Any] | None, said: dict[str, Any]) -> dict[str, Any]:
    """What was just said, on top of the form. A new name forgets the one picked before."""
    v = dict(values or {})
    for k, x in said.items():
        if x in (None, ""):
            continue
        v[k] = x
        v.pop(f"{k}_id", None)
        if k == "name":
            v.pop("is_new", None)
    if said.get("is_new"):
        v["is_new"] = True
    return v


async def save(ctx: ToolContext, action: str, values: dict[str, Any]) -> dict[str, Any]:
    """Checks once more, then saves. ``ToolError('not_ready')`` when something is missing or changed meanwhile.
    One at a time for the same bill, item or name: a second tap meets the finished first one."""
    from app.services.create_lock import serialize_create

    who = values.get("bill_id") or values.get("bill") or values.get("item_id") or (values.get("supplier_id") or values.get("broker_id") if action in ("edit_supplier", "edit_broker") else None) or _s(values.get("name")).lower()
    async with serialize_create(ctx.db, f"change:{ctx.business_id}:{action}:{who}"):
        return await _save_now(ctx, action, values)


async def _save_now(ctx: ToolContext, action: str, values: dict[str, Any]) -> dict[str, Any]:
    card = await build(ctx, action, values)
    if card["changed"]:
        raise ToolError("not_ready", card["warning"])
    if not card["ready"]:
        raise ToolError("not_ready", card["issues"][0]["message"] if card["issues"] else card["open"]["why"])
    try:
        return await ACTIONS[action][1](ctx, card["values"])
    except HTTPException as e:
        from app.services.agent_actions import _detail_text

        await ctx.db.rollback()
        raise ToolError("not_saved", _detail_text(e.detail)) from e
    except ValidationError as e:
        await ctx.db.rollback()
        raise ToolError("not_saved", str(e.errors()[0].get("msg", "Check the form")).removeprefix("Value error, ")) from e


def question(card: dict[str, Any]) -> str:
    """What to ask next, in one line, with the names to choose from."""
    if card.get("open"):
        return card["open"]["why"]
    if not card["issues"]:
        return card["warning"] or "The form is ready. Check it, then tap Save."
    out = []
    for i in card["issues"][:3]:
        picks = card["values"].get(f"{i['field']}_picks") or []
        out.append(i["message"] + (" " + "; ".join(p[1] for p in picks) if picks else ""))
    return " ".join(out)


READ_AT_MOST = 6  # more lines than this are not read out: they are checked on the screen
_ML = {
    "message": "ഓണറോട് എന്ത് പറയണം",
    "name": "പേര്", "new_name": "പുതിയ പേര്", "supplier": "ഏത് supplier", "payment_days": "payment എത്ര ദിവസം", "discount": "discount എത്ര ശതമാനം", "place": "സ്ഥലം", "phone": "ഫോൺ നമ്പർ", "gst": "GST നമ്പർ", "broker": "broker", "commission": "commission", "category": "category", "item": "ഏത് ഐറ്റം", "type": "subcategory", "bill": "ഏത് bill",
    "qty": "എത്ര എണ്ണം", "reason": "കാരണം", "amount": "എത്ര രൂപ", "rate": "purchase rate", "sell": "selling rate", "reorder": "reorder level", "hsn": "HSN",
}


def ask(card: dict[str, Any], lang: str) -> str:
    if lang != "ml":
        return question(card)
    if card["ready"]:
        return "ഫോം റെഡിയാണ്. നോക്കിയിട്ട് Save അമർത്തൂ."
    if card.get("open"):
        return "ഇതിന് Receive page തുറക്കണം. താഴെ കാണുന്ന button അമർത്തൂ."
    names = list(dict.fromkeys(_ML.get(i["field"], "കിട്ടിയ എണ്ണം" if i["field"].startswith("got:") else i["field"]) for i in card["issues"]))
    return ", ".join(names[:4]) + " പറയൂ."


def read_back(card: dict[str, Any]) -> dict[str, str]:
    """Everything on the form in one sentence, for a spoken yes."""
    fact = " ".join(v for k, v in card["facts"] if k in ("Item", "Supplier", "Broker"))
    bill = card["values"].get("bill")
    fact = f"{bill} {fact}".strip() if bill else fact
    parts = []
    for f in card["fields"]:
        v = f["value"]
        if v in (None, "") or (f["key"] == "commission_type") or (f["key"].startswith("bad:") and not v):
            continue
        if f["key"].startswith("got:"):
            parts.append(f"{f['title']} {_g(v)} received")
            continue
        if f["key"].startswith("bad:"):
            parts.append(f"{_g(v)} of them damaged")
            continue
        if f["options"] and f["kind"] == "select":
            v = dict(f["options"]).get(v, v)
        shown = _rs(v) if f["kind"] == "money" else _g(v) if f["kind"] == "number" else str(v)
        if f["key"] == "commission":
            kind = card["values"].get("commission_type") or next((x["was"] for x in card["fields"] if x["key"] == "commission_type"), None) or "percent"
            shown = f"{_g(v)} percent" if kind == "percent" else _rs(v)
        if f["key"] == "phone":
            shown = " ".join(str(v))  # one digit at a time, so a wrong one is heard
        parts.append(shown if f["key"] == "name" else f"{f['label']} {shown}")
    if card["action"] == "tell_owner":
        about = f"{fact}. " if fact and fact.lower() not in card["values"]["message"].lower() else ""
        return {"en": f"To the owner: {about}{card['values']['message']}. Shall I send it?", "ml": f"ഓണറോട്: {about}{card['values']['message']}. അയക്കട്ടെ?"}
    text = f"{card['title']}: " + ", ".join(([fact] if fact else []) + parts)
    return {"en": f"{text}. Shall I save it?", "ml": f"{text}. Save ചെയ്യട്ടെ?"}


def tell(card: dict[str, Any]) -> dict[str, Any]:
    """What the live voice is told after every change of the form."""
    if not card["ready"]:
        out: dict[str, Any] = {"ask": {"en": ask(card, "en"), "ml": ask(card, "ml")}}
        picks = {i["field"]: [p[1] for p in card["values"][f"{i['field']}_picks"]] for i in card["issues"] if card["values"].get(f"{i['field']}_picks")}
        return out | ({"choose_from": picks} if picks else {})
    if card["action"].startswith("delete_"):
        return {"needs_tap": f"{card['warning']} Say what will be deleted, and ask the person to press Delete on the screen."}
    if sum(1 for f in card["fields"] if f["key"].startswith("got:")) > READ_AT_MOST:
        return {"needs_tap": "There are many items. Ask the person to check the list and press Save on the screen."}
    if not ai_risk.by_voice(card["action"]):
        return {"needs_tap": "Bills and payments are saved with the button. Ask the person to check the form and press Save on the screen."}
    if card["warning"]:
        return {"needs_tap": f"{card['warning']} Ask the person to check it and press Save on the screen."}
    return {"read_back": read_back(card)}


def summary(action: str, values: dict[str, Any]) -> str:
    """One line for the list of waiting changes."""
    title = {"create_supplier": "New supplier", "create_broker": "New broker", "create_category": "New category", "create_subcategory": "New subcategory", "edit_supplier": "Change supplier", "edit_broker": "Change broker", "edit_item": "Change item", "receive_goods": "Receive goods",
             "report_damage": "Damaged goods", "tell_owner": "To the owner", "supplier_payment": "Payment", "edit_purchase": "Change bill", "cancel_purchase": "Cancel bill",
             "delete_item": "Delete item", "delete_supplier": "Delete supplier", "delete_broker": "Delete broker", "delete_category": "Delete category"}[action]
    what = values.get("message") or values.get("bill") or values.get("item") or values.get("name") or (values.get(action.split("_", 1)[1]) if action.startswith(("edit_", "delete_")) else "") or ""
    more = _rs(values["amount"]) if action == "supplier_payment" and values.get("amount") else values.get("item") if action in ("report_damage", "edit_purchase") else ""
    return f"{title}: {what}" + (f", {more}" if more else "")


def tools() -> list[Tool]:
    """The same actions for the chat and connected AI tools."""
    def one(name: str, description: str, params: dict[str, type], optional: dict[str, type], permission: str | None = None, managers: bool = False, owner: bool = False) -> Tool:
        async def prepare(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
            card = await build(ctx, name, args)
            if not card["ready"]:
                raise ToolError("need_more", question(card))
            return card["values"]

        async def run(ctx: ToolContext, args: dict[str, Any]) -> Any:
            return await save(ctx, name, args)

        return Tool(name, description + " Leave out what they did not say: the form asks for it. Never guess.", params, run, writes=True, permission=permission, optional=optional,
                    summarize=lambda a: summary(name, a), prepare=prepare, roles=NOT_OWNER if name == "tell_owner" else OWNERS if owner else MANAGERS if managers else None)

    bill = "bill is the bill number like PUR-2026-0012, or the supplier's name."
    return [
        one("create_supplier", "Add a new supplier. gst is the 15 letter GST number.", {}, {"name": str, "place": str, "phone": str, "gst": str, "address": str, "broker": str, "is_new": bool}, managers=True),
        one("create_broker", "Add a new broker. commission_type is percent or flat.", {}, {"name": str, "place": str, "phone": str, "commission": float, "commission_type": str, "is_new": bool}, managers=True),
        one("create_category", "Add a new item category.", {}, {"name": str, "is_new": bool}, managers=True),
        one("create_subcategory", "Add a subcategory inside a category.", {}, {"name": str, "category": str, "is_new": bool}, managers=True),
        one("edit_supplier", "Change a supplier that is already there: phone, place, GST number, address, usual payment days, usual discount in percent, or new_name. supplier is the one that is meant.", {}, {"supplier": str, "phone": str, "place": str, "gst": str, "address": str, "payment_days": int, "discount": float, "new_name": str}, managers=True),
        one("edit_broker", "Change a broker that is already there: phone, place, commission (commission_type percent or flat), usual payment days, or new_name. broker is the one that is meant.", {}, {"broker": str, "phone": str, "place": str, "commission": float, "commission_type": str, "payment_days": int, "discount": float, "new_name": str}, managers=True),
        one("edit_item", "Change an item that is already there: sell is the selling rate (sell_basis per_unit or per_kg), reorder the reorder level, rack, hsn, type the subcategory.", {}, {"item": str, "sell": float, "sell_basis": str, "reorder": float, "rack": str, "hsn": str, "type": str}),
        one("receive_goods", f"The goods of a bill have come: check them in and add them to stock. {bill} lines is a list of {{item, received, damaged}}; all_received true only when they said everything came in full.", {}, {"bill": str, "lines": list, "all_received": bool}, "stock_edit"),
        one("report_damage", f"Some goods of a bill are damaged. {bill} reason is one of {', '.join(REASONS)}.", {}, {"bill": str, "item": str, "qty": float, "reason": str, "notes": str}, "stock_edit"),
        one("tell_owner", "Send the owner a short message, for example that an item is finished. message is what they said, in their words. item only when it is about one.", {}, {"message": str, "item": str}),
        one("supplier_payment", f"Write down money paid to a supplier for a bill, added to what was paid before. No money is sent. {bill} full true when they paid all of the balance.", {}, {"bill": str, "amount": float, "full": bool}, "purchase_edit"),
        one("edit_purchase", f"Change the quantity, purchase rate (rate) or selling rate (sell) of one item on a bill whose goods have not come yet. {bill} rate_basis and sell_basis are per_kg or per_unit.", {}, {"bill": str, "item": str, "qty": float, "rate": float, "rate_basis": str, "sell": float, "sell_basis": str}, "purchase_edit"),
        one("cancel_purchase", f"Cancel a bill. {bill} reason is why. Also when they say delete the bill.", {}, {"bill": str, "reason": str}, "purchase_edit"),
        *(one(f"delete_{w}", f"Delete {'an' if w == 'item' else 'a'} {w} that nothing uses. {w} is the one that is meant. Only when they clearly said delete or remove.", {}, {w: str}, "delete_access", owner=True) for w in ("item", "supplier", "broker", "category")),
    ]
