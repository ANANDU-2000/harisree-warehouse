"""HTTP surface of the shared tool registry (F1b): list tools, call a read, propose/confirm a write.

The in-app agent, voice and MCP all go through these same endpoints.
"""
from __future__ import annotations

import asyncio
import hashlib
import secrets
import time
import uuid
from functools import partial
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import get_current_user, require_membership, require_permission
from app.models import AgentPendingAction, CatalogItem, Membership, User
from app.routers import search as search_router
from app.services.permissions import effective_permissions
from app.middleware.rate_limit import SlidingWindowLimiter
from app.services import agent_actions as A
from app.services import agent_records as RECORDS
from app.services import agent_reports as R
from app.services import agent_reports_more as M
from app.services import ai_meter
from app.services.agent_item_card import card_for_chat as item_card_for_chat
from app.services.agent_purchase_card import card_for_chat
from app.services.tool_registry import CONFIRM_TTL_SECONDS, Tool, ToolContext, ToolError, ToolRegistry

router = APIRouter(prefix="/v1/businesses/{business_id}/agent", tags=["agent"])


async def _search_items(ctx: ToolContext, args: dict[str, Any]) -> Any:
    out = await search_router.unified_search(
        uuid.UUID(ctx.business_id), ctx.membership, ctx.db, q=args["query"], supplier_id=None
    )
    return {
        "catalog_items": out.catalog_items[:10],
        "suppliers": out.suppliers[:5],
    }


async def _stock_of(ctx: ToolContext, args: dict[str, Any]) -> Any:
    needle = args["item"].strip()
    if not needle:
        return {"items": []}
    r = await ctx.db.execute(
        select(CatalogItem)
        .where(
            CatalogItem.business_id == uuid.UUID(ctx.business_id),
            CatalogItem.deleted_at.is_(None),
            CatalogItem.name.ilike(f"%{needle}%"),
        )
        .order_by(CatalogItem.name)
        .limit(5)
    )
    from app.services.stock_in_hand import in_hand_map

    items = r.scalars().all()
    hand = await in_hand_map(ctx.db, uuid.UUID(ctx.business_id), [i.id for i in items])
    return {
        "items": [
            {
                "id": str(i.id),
                "name": i.name,
                "current_stock": float(hand[i.id]),
                "system_stock": float(i.current_stock or 0),
                "unit": i.stock_unit or i.default_unit,
                "reorder_level": float(i.reorder_level or 0),
            }
            for i in items
        ]
    }


async def _record_count(ctx: ToolContext, args: dict[str, Any]) -> Any:
    from decimal import Decimal

    from app.routers.stock.stock_detail import record_physical_stock_count
    from app.schemas.stock import PhysicalStockCountIn

    try:
        item_id = uuid.UUID(args["item_id"])
    except ValueError as e:
        raise ToolError("bad_argument", "item_id") from e
    body = PhysicalStockCountIn(
        counted_qty=Decimal(str(args["counted_qty"])),
        notes="Recorded by agent after confirmation",
        idempotency_key="agent:" + uuid.uuid4().hex,
    )
    out = await record_physical_stock_count(
        uuid.UUID(ctx.business_id), item_id, body, ctx.db, ctx.user, ctx.membership
    )
    return out.model_dump(mode="json")


async def _delivery_pipeline(ctx: ToolContext, args: dict[str, Any]) -> Any:
    from app.services import trade_purchase_service as tps

    out = await tps.get_trade_purchase_delivery_pipeline(ctx.db, uuid.UUID(ctx.business_id))
    return out.model_dump(mode="json")


async def _mark_arrived(ctx: ToolContext, args: dict[str, Any]) -> Any:
    import json

    from fastapi.responses import JSONResponse

    from app.routers.trade_purchases import arrive_trade_purchase
    from app.schemas.trade_purchases import TradePurchaseArriveIn

    try:
        pid = uuid.UUID(args["purchase_id"])
    except ValueError as e:
        raise ToolError("bad_argument", "purchase_id") from e
    out = await arrive_trade_purchase(
        uuid.UUID(ctx.business_id),
        pid,
        TradePurchaseArriveIn(notes="Marked arrived by agent after confirmation"),
        ctx.user,
        ctx.db,
        ctx.membership,
    )
    if isinstance(out, JSONResponse):
        return json.loads(out.body)
    return out.model_dump(mode="json")


async def _purchase_summary(ctx: ToolContext, args: dict[str, Any]) -> Any:
    from datetime import date

    from sqlalchemy import and_, func

    from app.models import TradePurchase, TradePurchaseLine
    from app.services import trade_query as tq

    try:
        d_from, d_to = date.fromisoformat(args["date_from"]), date.fromisoformat(args["date_to"])
    except ValueError as e:
        raise ToolError("bad_argument", "date") from e
    if d_to < d_from or (d_to - d_from).days > 366:
        raise ToolError("bad_argument", "date range")
    amt = tq.trade_line_amount_expr()
    q = (
        select(
            func.count(func.distinct(TradePurchase.id)).label("deals"),
            func.coalesce(func.sum(amt), 0.0).label("total_purchase"),
            func.coalesce(func.sum(TradePurchaseLine.qty), 0.0).label("total_qty"),
        )
        .select_from(TradePurchaseLine)
        .join(TradePurchase, TradePurchase.id == TradePurchaseLine.trade_purchase_id)
        .where(
            and_(
                TradePurchase.business_id == uuid.UUID(ctx.business_id),
                tq.trade_purchase_status_in_reports(),
                TradePurchase.purchase_date >= d_from,
                TradePurchase.purchase_date <= d_to,
            )
        )
    )
    m = (await ctx.db.execute(q)).mappings().one()
    return {
        "date_from": d_from.isoformat(),
        "date_to": d_to.isoformat(),
        "deals": int(m["deals"] or 0),
        "total_purchase": float(m["total_purchase"] or 0),
        "total_qty": float(m["total_qty"] or 0),
    }


def build_registry() -> ToolRegistry:
    reg = ToolRegistry()
    reg.register(
        Tool(
            "report",
            "The answer to any question about the business, as figures and charts the app draws itself. topic is one of: "
            "purchases (spend and bills in a period; name = one supplier), item (stock, reorder level and last price of ONE item; name = the item), "
            "sellers (who sells an item or kind of item, or the phone number of a supplier or broker, to call them; name = the item, kind or person), suppliers (who was bought from most), brokers, stock (whole warehouse now), low_stock (what is low and what to order), "
            "sold (what went down: sold or missing), not_checked (not counted yet), deliveries (goods still to come), prices (price changes), "
            "staff (what people did, who has not counted, when somebody was last active; name = one person, or me), alerts (what went wrong, alerts and problems in a period), status (how is the shop: one summary of buying, stock, deliveries, losses and people), lists (how many items, suppliers, brokers, categories there are; show = items, suppliers, brokers, categories or subcategories when they ask to list them or for the names), "
            "bill (ONE bill: items, total, paid, balance, received or not; name = its number, or the supplier for their last bill; show = share when they want to send it or share its PDF), supplier or broker (ONE person: bills, usual items, balance, phone; name = the person), "
            "payments (what we have to pay suppliers, due and late; name = one supplier), history (what happened to ONE item: who, what, when; name = the item), moving (slow, fast and not moving stock; show = slow or fast), "
            "category (stock and purchases of ONE category; name), how_to (how something is done in this app; name = one of the guide's keys: " + M.guide_keys() + "). "
            "id = the id of the record that is open on the page, when they say 'this'. "
            "chart = pie, bar or line, only when they ask for one. "
            "show = bills when they ask for the bills or recent purchases themselves. period is one of today, yesterday, week, last_week, month, last_month, year; or give date_from and date_to as YYYY-MM-DD.",
            {"topic": str},
            R.run_report,
            optional={"period": str, "date_from": str, "date_to": str, "name": str, "show": str, "chart": str, "id": str},
        )
    )
    reg.register(
        Tool(
            "search_items",
            "Find catalog items and suppliers by name",
            {"query": str},
            _search_items,
        )
    )
    reg.register(
        Tool("stock_of", "Current stock of items matching a name", {"item": str}, _stock_of)
    )
    reg.register(
        Tool(
            "adjust_stock",
            "ADD or REMOVE stock of an item (changes stock by a quantity, unlike record_physical_count which records how many are on the shelf). "
            "change is the quantity to add (positive) or remove (negative); item_id is the item's id or exact name.",
            {"item_id": str, "change": float},
            A.run_adjust_stock,
            writes=True,
            permission="stock_edit",
            optional={"reason": str},
            summarize=A.summarize_adjust,
            prepare=A.prepare_adjust,
        )
    )
    reg.register(
        Tool(
            "record_physical_count",
            "Record a physical count for an item: what is in hand becomes the counted quantity (System, the purchase book, is unchanged). "
            "item_id is the item's id from search_items OR its exact name.",
            {"item_id": str, "counted_qty": float},
            _record_count,
            writes=True,
            permission="stock_edit",
            summarize=A.summarize_count,
            prepare=A.prepare_count,
        )
    )
    reg.register(
        Tool("delivery_pipeline", "Counts of purchases by delivery stage", {}, _delivery_pipeline)
    )
    reg.register(
        Tool(
            "mark_purchase_arrived",
            "Mark a purchase as arrived at the warehouse (does not add stock)",
            {"purchase_id": str},
            _mark_arrived,
            writes=True,
            permission="stock_edit",
            summarize=lambda a: f"Mark purchase {a['purchase_id']} as arrived",
        )
    )
    reg.register(
        Tool(
            "purchase_summary",
            "Number of deals, total purchase amount and quantity for a date range (max 1 year)",
            {"date_from": str, "date_to": str},
            _purchase_summary,
            permission="reports_access",
        )
    )
    from app.services import agent_sales as S

    reg.register(
        Tool(
            "create_sale",
            "Create a customer bill (sale) and take the stock out. lines is a list of {item, qty, rate} (rate optional: uses the item's selling rate). "
            "customer is the customer name; paid_amount and payment_mode (cash, upi, card, bank, credit) are optional.",
            {"lines": list},
            S.run_create_sale,
            writes=True,
            permission="stock_edit",
            optional={"customer": str, "discount": float, "paid_amount": float, "payment_mode": str},
            summarize=S.summarize_sale,
            prepare=S.prepare_sale,
        )
    )
    reg.register(
        Tool(
            "record_sale_payment",
            "Record a customer payment against a bill. bill is the bill number like SB-000012.",
            {"bill": str, "amount": float},
            S.run_payment,
            writes=True,
            permission="stock_edit",
            optional={"payment_mode": str},
            summarize=S.summarize_payment,
            prepare=S.prepare_payment,
        )
    )
    reg.register(Tool("recent_sales", "Latest customer bills (bill number, date, customer, total, balance due)", {}, S.run_recent_sales, optional={"limit": int}))
    reg.register(
        Tool(
            "sales_summary",
            "Number of bills, sales total, tax, paid, due and profit for a date range (max 1 year)",
            {"date_from": str, "date_to": str},
            S.run_sales_summary,
            permission="reports_access",
        )
    )
    reg.register(
        Tool(
            "low_stock",
            "Items at or below their reorder level, worst first (count, how many are out of stock, item list)",
            {},
            A.run_low_stock,
            optional={"limit": int},
        )
    )
    reg.register(
        Tool(
            "recent_purchases",
            "Most recent purchases: number, date, supplier, status, delivery status, amount",
            {},
            A.run_recent_purchases,
            optional={"limit": int},
        )
    )
    reg.register(
        Tool(
            "create_item",
            "Create one new catalog item, or a group. unit is one of kg, box, piece, bag, tin. Bag items need kg_per_bag "
            "(or the weight in the name, e.g. SUGAR 50KG). For several items or sizes send lines: a list of {name, unit, size, subcategory, buy, sell, basis}; "
            "size is kg in a bag, pieces in a box, kg in a tin; buy and sell are rates, basis per_kg or per_unit. Leave out what they did not say: the form asks for it.",
            {"name": str, "unit": str},
            A.run_create_item,
            writes=True,
            optional={"category": str, "kg_per_bag": float, "lines": list, "subcategory": str, "supplier": str, "broker": str, "buy": float, "sell": float, "basis": str},
            summarize=A.summarize_item,
            prepare=A.prepare_item,
        )
    )
    reg.register(
        Tool(
            "create_purchase",
            "Prepare a purchase from a supplier for the user to confirm. lines is a list of {item, qty, unit, rate, rate_basis, selling_rate, selling_rate_basis}. "
            "item is the exact item name. qty is a whole number for bag, box, tin and piece. unit is kg, bag, box, piece or tin. "
            "rate is the price; for bags send rate_basis: per_kg or per_bag, from the user's words. "
            "rate is the purchase rate; selling_rate (optional) is the price we sell at, with selling_rate_basis for bags. "
            "Omit rate only if the user wants the item's saved rate. GST comes from the catalog; set gst_inclusive true only if the user "
            "says the rate already includes GST. purchase_date is YYYY-MM-DD, defaults to today; if the user's date is far from today, "
            "confirm it and send confirm_date true. Call this even when details are missing: the form asks for them. Never guess a rate or quantity.",
            {"supplier": str, "lines": list},
            A.run_create_purchase,
            writes=True,
            permission="purchase_create",
            optional={"purchase_date": str, "invoice_number": str, "gst_inclusive": bool, "confirm_date": bool},
            summarize=A.summarize_purchase,
            prepare=A.prepare_purchase,
        )
    )
    for t in RECORDS.tools():
        reg.register(t)
    return reg


REGISTRY = build_registry()

# Usage caps: every chat/voice turn can call a paid model, so each user gets a bounded number
# per hour (429 beyond it). Tool calls without a model (list/call/confirm) are not capped here.
_CHAT_LIMITER = SlidingWindowLimiter(max_requests=60, window_seconds=3600.0)
_VOICE_LIMITER = SlidingWindowLimiter(max_requests=30, window_seconds=3600.0)


def _enforce_cap(limiter: SlidingWindowLimiter, user: "User") -> None:
    if not limiter.allow(f"agent:{user.id}"):
        raise HTTPException(429, "Too many assistant requests this hour. Please try again later.")


class DbPendingStore:
    """Pending confirmations in the database: survive restarts and are shared by workers.

    Only a hash of the token is stored; ``pop`` deletes the row, so a token works once.
    """

    def __init__(self, db: AsyncSession) -> None:
        self._db = db

    @staticmethod
    def _hash(token: str) -> str:
        return hashlib.sha256(token.encode()).hexdigest()

    async def put(self, token: str, p: Any, now: float) -> None:
        from datetime import datetime, timedelta, timezone

        self._db.add(
            AgentPendingAction(
                token_hash=self._hash(token),
                business_id=uuid.UUID(p.business_id),
                user_id=uuid.UUID(p.user_id),
                tool=p.tool,
                args_json=p.args,
                expires_at=datetime.now(timezone.utc) + timedelta(seconds=CONFIRM_TTL_SECONDS),
            )
        )
        await self._db.commit()

    async def pop(self, token: str) -> Any | None:
        r = await self._db.execute(
            select(AgentPendingAction).where(AgentPendingAction.token_hash == self._hash(token))
        )
        return await self._consume(r.scalar_one_or_none())

    async def _consume(self, row: Any) -> Any | None:
        from datetime import datetime, timezone

        from app.services.tool_registry import _Pending

        if row is None:
            return None
        res = await self._db.execute(delete(AgentPendingAction).where(AgentPendingAction.id == row.id))
        await self._db.commit()
        if res.rowcount != 1:
            return None  # another worker consumed it first
        exp = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=timezone.utc)
        alive = exp >= datetime.now(timezone.utc)
        # The registry treats expires_at as "valid while >= its clock".
        return _Pending(
            tool=row.tool,
            args=dict(row.args_json or {}),
            business_id=str(row.business_id),
            user_id=str(row.user_id),
            expires_at=float("inf") if alive else float("-inf"),
        )

_STATUS = {
    "unknown_tool": 404,
    "forbidden": 403,
    "invalid_or_expired_token": 400,
}


def _http(e: ToolError) -> HTTPException:
    status_code = _STATUS.get(e.code, 422)
    if status_code == 422 and str(e) != e.code:
        return HTTPException(status_code, {"code": e.code, "message": str(e)})  # the user needs the reason, not a code
    return HTTPException(status_code, e.code)


# The activity table takes a fixed list of codes (a rule in Postgres); this one means "a person checked it and said yes".
ACTIVITY_CODE = "VERIFICATION"


def _make_audit(db: AsyncSession, business_id: uuid.UUID, user: User, source: str | None = None, about: str = ""):
    async def audit(tool_name: str, args: dict[str, Any]) -> None:
        from app.services.staff_audit import log_staff_activity_best_effort

        what = about or f"{tool_name.replace('_', ' ').capitalize()}{': ' + str(args.get('name') or args.get('item_name') or args.get('item') or args.get('bill')) if isinstance(args, dict) and (args.get('name') or args.get('item_name') or args.get('item') or args.get('bill')) else ''}"
        await log_staff_activity_best_effort(
            db,
            business_id=business_id,
            user=user,
            action_type=ACTIVITY_CODE,
            item_name=(what + (f", through {source}" if source else ""))[:255],
            details={"tool": tool_name, "args": args, "approved_by_user": True, **({"source": source} if source else {})},
        )
        await db.commit()

    return audit


def _ctx(business_id: uuid.UUID, m: Membership, db: AsyncSession, user: User, source: str | None = None, about: str = "") -> ToolContext:
    ctx = ToolContext(
        business_id=str(business_id),
        user_id=str(m.user_id),
        role=m.role,
        permissions=effective_permissions(m.role, m.permissions_json),
        db=db,
        membership=m,
        user=user,
        store=DbPendingStore(db),
        audit=_make_audit(db, business_id, user, source, about),
    )
    return ctx


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=1000)


class ScreenIn(BaseModel):
    """What the person is looking at, so "this item" and "why" are understood. Facts only; never used for permissions."""

    page: str = Field(default="", max_length=120)
    route: str = Field(default="", max_length=200)
    facts: list[Annotated[str, Field(max_length=200)]] = Field(default_factory=list, max_length=20)
    form: dict[str, Any] | None = None  # the open purchase form, if any
    did: list[Annotated[str, Field(max_length=200)]] = Field(default_factory=list, max_length=10)  # the last things the person did; never saved

    def for_ai(self) -> dict[str, Any] | None:
        out = {k: v for k, v in self.model_dump().items() if v}
        return out or None


async def _open_page(ctx: ToolContext, screen: ScreenIn | None) -> dict[str, Any] | None:
    from app.services.page_facts import page_facts

    return await page_facts(REGISTRY, ctx, screen.route, screen.page) if screen else None


def _people(ctx: ToolContext):
    """The shop's supplier and broker names: an answer may not speak of one that no result named."""
    async def load() -> list[str]:
        from app.models import Broker, Supplier

        bid = uuid.UUID(ctx.business_id)
        return [n for M in (Supplier, Broker) for n in (await ctx.db.execute(select(M.name).where(M.business_id == bid))).scalars().all() if n]

    return load


async def _kept(events: Any, ctx: ToolContext, question: str):
    """The same events; a question the data could not answer is kept for the owner's list."""
    from app.services import unanswered

    async for ev in events:
        yield ev
        if ev.get("missing"):
            await unanswered.note(ctx.db, uuid.UUID(ctx.business_id), question, str(ev["missing"]))


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    history: list[ChatTurn] = Field(default_factory=list, max_length=12)
    screen: ScreenIn | None = None
    lang: Literal["en", "ml"] | None = None  # the language the person chose; ml = every answer in Malayalam


async def _change_card(action: str, ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    return await RECORDS.build(ctx, action, args)


# Tools the chat shows as an editable card instead of a confirm line (see services/agent_purchase_card.py).
_CARD_BUILDERS = {"create_purchase": card_for_chat, "create_item": item_card_for_chat, **{a: partial(_change_card, a) for a in RECORDS.ACTIONS}}
# Tools whose answer the server words itself, so one AI call is enough.
_ANSWERERS = {"report": R.say}

HEDGE_AFTER_S = 1.2  # no answer by then: a second provider is asked too, for reports only
PLANNER_TIMEOUT_S = 20.0  # one provider may take this long; then the next is tried


# Content-Encoding: identity stops an older Starlette from holding the whole reply back until it ends.
_STREAM_HEADERS = {"Cache-Control": "no-store", "Content-Encoding": "identity", "X-Accel-Buffering": "no"}


async def _race(prompt: str, first: tuple[str, Any], second: tuple[str, Any]) -> dict[str, Any] | None:
    """The first provider's answer; if it is slow, the second one's when that is a report. A purchase or a change
    always waits for the first provider, which reads those more reliably. None when both failed."""
    from app.services import voice_turn as vt

    async def ask(name: str, fn: Any) -> dict[str, Any] | None:
        try:
            return await asyncio.wait_for(fn(prompt), PLANNER_TIMEOUT_S)
        except Exception:  # noqa: BLE001 - the other provider answers instead
            vt.mark_down("llm:" + name)
            return None

    a = asyncio.create_task(ask(*first))
    b: asyncio.Task | None = None
    try:
        await asyncio.wait({a}, timeout=HEDGE_AFTER_S)
        if a.done() and a.result() is not None:
            return a.result()
        b = asyncio.create_task(ask(*second))
        if not a.done():
            await asyncio.wait({a, b}, return_when=asyncio.FIRST_COMPLETED)
            if not a.done() and isinstance(b.result(), dict) and b.result().get("tool") == "report":
                return b.result()
        out = await a
        return out if out is not None else await b
    finally:
        for t in (a, b):
            if t is not None and not t.done():
                t.cancel()


def not_set_up(what: str, m: Membership, lang: str | None = None) -> str:
    if lang == "ml":
        return ("വോയ്സ്" if what == "Voice" else "ഈ ചോദ്യത്തിന് എ ഐ വേണം. അത്") + " ഇതുവരെ സെറ്റ് ചെയ്തിട്ടില്ല. " + ("Settings തുറന്ന് “AI usage and keys” എന്നതിൽ Google AI key ചേർക്കുക." if m.role == "owner" else "Settings-ൽ AI key ചേർക്കാൻ ഓണറോട് പറയുക.")
    return f"{what} is not set up yet. " + ("Add your Google AI key in Settings, AI usage and keys." if m.role == "owner" else "Ask the owner to add the AI key in Settings.")


async def get_planner(db: AsyncSession, business_id: uuid.UUID):
    """Planner that tries Gemini, then Groq, then OpenRouter; None when no key is set."""
    from app.services import ai_setup, llm_intent
    from app.services.agent_loop import build_json_planner
    from app.services.llm_failover import resolve_provider_keys

    settings = await ai_setup.settings_for(db, business_id)
    keys = await resolve_provider_keys(settings, db, business_id)
    chain = []
    if keys.get("gemini"):
        k = keys["gemini"]
        chain.append(("gemini", lambda prompt, k=k: llm_intent._gemini_json(prompt, settings, k)))
    if keys.get("groq"):
        k = keys["groq"]
        chain.append(("groq", lambda prompt, k=k: llm_intent._groq_json(prompt, settings, k)))
    if keys.get("openrouter"):
        k = keys["openrouter"]
        chain.append(
            (
                "openrouter",
                lambda prompt, k=k: llm_intent._openai_json(
                    prompt,
                    settings,
                    k,
                    base_url="https://openrouter.ai/api/v1",
                    model=getattr(settings, "openrouter_model", None) or "openai/gpt-4.1-mini",
                ),
            )
        )
    if not chain:
        return None

    async def call(prompt: str):
        from app.services import voice_turn as vt

        last: Exception | None = None
        # A provider that just failed or hung is skipped for a minute, so one dead provider does not slow every step.
        live = [c for c in chain if not vt.is_down("llm:" + c[0])] or chain
        if len(live) > 1 and live[1][0] == "groq":
            out = await _race(prompt, live[0], live[1])
            if out is not None:
                return out
            live = [c for c in live[2:]]
        for name, fn in live:
            try:
                out = await asyncio.wait_for(fn(prompt), PLANNER_TIMEOUT_S)
                if out is not None:
                    return out
            except Exception as e:  # noqa: BLE001 - try the next provider
                last = e
                vt.mark_down("llm:" + name)
        if last:
            raise last
        return None

    return build_json_planner(call)


class CallIn(BaseModel):
    args: dict[str, Any] = Field(default_factory=dict)


class ConfirmIn(BaseModel):
    confirm_token: str = Field(min_length=8, max_length=200)


@router.get("/tools")
async def list_tools(
    business_id: uuid.UUID,
    m: Annotated[Membership, Depends(require_membership)],
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    return REGISTRY.describe(_ctx(business_id, m, db, user))


ALERT_KINDS = ("low_stock", "count_mismatch", "stock_mismatch", "stock_variance", "staff_system_stock_edit", "damage_report", "bill_removed", "rate_change", "payment_due_soon", "supplier_delayed", "delivery_idle", "staff_message", "app_problem", "whatsapp_failed", "order_new", "order_cancelled")
_ALERT_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_ALERT_TTL_S = 15.0


@router.get("/alerts")
async def live_alerts(
    business_id: uuid.UUID,
    m: Annotated[Membership, Depends(require_membership)],
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """What the chat shows as live alerts: items at or under reorder level right now, plus this user's
    unread stock / payment / delivery alerts. Polled by the Assistant page; the low-stock part is cached
    for a few seconds per business so many open chats cost one query.
    """
    from time import monotonic

    from app.models import AppNotification

    key = str(business_id)
    hit = _ALERT_CACHE.get(key)
    if hit and monotonic() - hit[0] < _ALERT_TTL_S:
        low = hit[1]
    else:
        low = await A.low_stock_snapshot(db, business_id, limit=10)
        _ALERT_CACHE[key] = (monotonic(), low)
    rows = (
        await db.execute(
            select(AppNotification)
            .where(
                AppNotification.business_id == business_id,
                AppNotification.user_id == m.user_id,
                AppNotification.read_at.is_(None),
                AppNotification.kind.in_(ALERT_KINDS),
            )
            .order_by(AppNotification.created_at.desc())
            .limit(10)
        )
    ).scalars().all()
    from app.services import alert_rules

    mine = (await alert_rules.choices(db, business_id, [m.user_id]))[m.user_id]
    aloud = (m.role or "").lower() == "owner" and mine["speak"]  # only the owner is spoken to, and not between 9 pm and 7 am
    aloud = aloud and not alert_rules.night()
    return {
        "low_stock": low,
        "notifications": [
            {
                "id": str(n.id),
                "kind": n.kind,
                "title": n.title,
                "body": n.body,
                "priority": n.priority,
                "created_at": n.created_at.isoformat() if n.created_at else None,
                "action_route": n.action_route,
                "related_item_id": str(n.related_item_id) if n.related_item_id else None,
                "say": (n.payload or {}).get("say") if aloud and not alert_rules.is_off(n.kind, mine) else None,
            }
            for n in rows
        ],
    }


@router.post("/tools/{name}/call")
async def call_tool(
    business_id: uuid.UUID,
    name: str,
    body: CallIn,
    m: Annotated[Membership, Depends(require_membership)],
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    ctx = _ctx(business_id, m, db, user)
    try:
        tool = REGISTRY._tools.get(name)
        if tool is not None and tool.writes:
            return await REGISTRY.propose(name, body.args, ctx)
        return {"status": "ok", "result": await REGISTRY.call_read(name, body.args, ctx)}
    except ToolError as e:
        raise _http(e) from e


_TOKEN_ERRORS = ("invalid_or_expired_token", "forbidden", "unknown_tool")


@router.post("/confirm")
async def confirm_tool(
    business_id: uuid.UUID,
    body: ConfirmIn,
    m: Annotated[Membership, Depends(require_membership)],
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from dataclasses import replace

    ctx = _ctx(business_id, m, db, user)
    pending = await ctx.store.pop(body.confirm_token)  # single use, even if the save then fails
    try:
        return {"status": "done", "result": await REGISTRY.execute_pending(pending, ctx)}
    except ToolError as e:
        if e.code in _TOKEN_ERRORS or pending is None:
            raise _http(e) from e
        # The approval is used up, so give the user a fresh one: Try again must work, and a duplicate offers Save anyway.
        detail: dict[str, Any] = {"code": e.code, "message": str(e) if str(e) != e.code else "The save did not go through."}
        retry = replace(pending, args=dict(pending.args))
        detail["retry_token"] = secrets.token_urlsafe(16)
        await ctx.store.put(detail["retry_token"], retry, time.monotonic())
        status_code = 422
        if e.code == "duplicate_purchase":
            status_code = 409
            anyway = replace(pending, args={**pending.args, "allow_duplicate": True, "request_id": uuid.uuid4().hex})
            detail["save_anyway_token"] = secrets.token_urlsafe(16)
            await ctx.store.put(detail["save_anyway_token"], anyway, time.monotonic())
        raise HTTPException(status_code, detail) from e


@router.post("/chat")
async def chat(
    business_id: uuid.UUID,
    body: ChatIn,
    m: Annotated[Membership, Depends(require_membership)],
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Stream the agent's turn as newline-delimited JSON events (tool / text / confirm / done).

    Writes are only proposed here (a ``confirm`` event); nothing changes until
    ``POST /agent/confirm`` is called with its token.
    """
    import json

    from fastapi.responses import StreamingResponse

    from app.services.agent_loop import detect_lang, here_plan, quick_plan, run_agent

    _enforce_cap(_CHAT_LIMITER, user)
    ctx = _ctx(business_id, m, db, user)
    planner = await get_planner(db, business_id)

    async def events():
        NL = chr(10)
        page = await _open_page(ctx, body.screen)
        if planner is None and quick_plan(body.message) is None and here_plan(body.message, page) is None:
            yield json.dumps({"type": "text", "text": not_set_up("The assistant", m, body.lang or detect_lang(body.message))}) + NL
            yield json.dumps({"type": "done"}) + NL
            return
        turn = run_agent(REGISTRY, ctx, planner, body.message, history=[t.model_dump() for t in body.history], card_builders=_CARD_BUILDERS, answerers=_ANSWERERS, context=body.screen.for_ai() if body.screen else None, reply=body.lang, page=page, people=_people(ctx))
        async for ev in _kept(turn, ctx, body.message):
            yield json.dumps(ev, ensure_ascii=False) + NL

    return StreamingResponse(ai_meter.metered(events(), business_id, user.id), media_type="application/x-ndjson", headers=_STREAM_HEADERS)


def get_voice_clients(keys: dict[str, str | None] | None = None):
    """(stt, tts), or None when no speech provider is configured.

    SARVAM_API_KEY wins when set. Otherwise the AI keys: ``keys`` (owner settings first, then the server
    environment, the same ones chat uses) or, with none given, the server environment. Gemini then Groq
    Whisper for speech in, Gemini for speech out (needs the Gemini key).
    """
    from app.config import get_settings
    from app.services.voice_turn import (
        FailoverStt,
        GeminiStt,
        GeminiTts,
        GroqStt,
        SarvamStt,
        SarvamTts,
    )

    cfg = get_settings()
    if cfg.sarvam_api_key:
        return SarvamStt(cfg.sarvam_api_key), SarvamTts(cfg.sarvam_api_key)
    keys = keys or {}
    gemini = keys.get("gemini") or cfg.google_ai_api_key
    groq = keys.get("groq") or cfg.groq_api_key
    if not gemini:
        return None
    stt_chain = [GeminiStt(gemini)]
    if groq:
        stt_chain.append(GroqStt(groq))
    return FailoverStt(stt_chain), GeminiTts(gemini, first=keys.get("speech_model"))


@router.post("/voice")
async def voice(
    business_id: uuid.UUID,
    audio: UploadFile,
    m: Annotated[Membership, Depends(require_membership)],
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    lang: str = "ml",
    reply: Literal["en", "ml"] | None = None,
    history: Annotated[str, Form()] = "",
    screen: Annotated[str, Form(max_length=20_000)] = "",
):
    """Push-to-talk: recording in, NDJSON out (transcript, tool, text, confirm, audio, done).

    Spoken requests can only propose writes; the confirm event must be tapped.
    """
    import json

    from fastapi.responses import StreamingResponse

    from app.services.agent_loop import run_agent
    from app.services.voice_turn import MAX_AUDIO_BYTES, normalize_language, run_voice_turn

    _enforce_cap(_VOICE_LIMITER, user)
    data = await audio.read(MAX_AUDIO_BYTES + 1)
    ctx = _ctx(business_id, m, db, user)
    from app.config import get_settings
    from app.services.llm_failover import resolve_provider_keys

    from app.services import ai_setup

    clients = get_voice_clients({**await resolve_provider_keys(get_settings(), db, business_id), "speech_model": await ai_setup.speech_model(db, business_id)})
    planner = await get_planner(db, business_id)
    NL = chr(10)
    try:
        prior = [t.model_dump() for t in ChatIn(message="x", history=json.loads(history or "[]")).history]
    except Exception:  # bad or oversized history: ignore it, the turn still works
        prior = []
    try:
        seen = ScreenIn.model_validate_json(screen) if screen else None
    except ValueError:
        seen = None

    async def events():
        if clients is None or planner is None:
            yield json.dumps({"type": "text", "text": not_set_up("Voice", m, reply)}) + NL
            yield json.dumps({"type": "done"}) + NL
            return

        page = await _open_page(ctx, seen)

        def agent_for(text: str):
            return _kept(run_agent(REGISTRY, ctx, planner, text, history=prior, card_builders=_CARD_BUILDERS, answerers=_ANSWERERS, context=seen.for_ai() if seen else None, reply=reply, page=page, people=_people(ctx)), ctx, text)

        async for ev in run_voice_turn(clients[0], clients[1], data, audio.content_type or "audio/wav", agent_for, normalize_language(lang), reply):
            yield json.dumps(ev, ensure_ascii=False) + NL

    return StreamingResponse(ai_meter.metered(events(), business_id, user.id), media_type="application/x-ndjson", headers=_STREAM_HEADERS)


class CardIn(BaseModel):
    model_config = {"extra": "allow"}  # the draft: supplier, lines, terms, ... as the screen holds them
    allow_duplicate: bool = False


class RepeatIn(BaseModel):
    supplier: str | None = None
    supplier_id: str | None = None


@router.post("/purchase-card")
async def purchase_card(
    business_id: uuid.UUID,
    body: CardIn,
    m: Annotated[Membership, Depends(require_permission("purchase_create"))],
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Build or re-check the purchase card from a draft (the AI's reading, or the screen's edits). Saves nothing."""
    from app.services.agent_purchase_card import build_card

    draft = body.model_dump(exclude={"allow_duplicate"})
    return (await build_card(_ctx(business_id, m, db, user), draft))[0]


@router.post("/purchase-card/save")
async def purchase_card_save(
    business_id: uuid.UUID,
    body: CardIn,
    m: Annotated[Membership, Depends(require_permission("purchase_create"))],
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """The user's Save tap: re-checks the card with the same rules, then saves it as one purchase."""
    from app.services.agent_purchase_card import save_card

    draft = body.model_dump(exclude={"allow_duplicate"})
    return await save_card(_ctx(business_id, m, db, user), draft, body.allow_duplicate)


@router.post("/purchase-card/repeat")
async def purchase_card_repeat(
    business_id: uuid.UUID,
    body: RepeatIn,
    m: Annotated[Membership, Depends(require_permission("purchase_create"))],
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """The supplier's last purchase as a fresh card for today. No AI call."""
    from app.services.agent_purchase_card import repeat_card

    return await repeat_card(_ctx(business_id, m, db, user), body.supplier, body.supplier_id)
