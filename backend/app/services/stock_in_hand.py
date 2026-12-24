"""In hand: what is really on the shelf, derived from System stock and staff counts.

System (``CatalogItem.current_stock``) is the book figure: purchases received, less recorded sales and usage.
Sales are mostly not entered in this app, so staff count the shelf. A count never changes System; it says how far
the shelf is from the book at that moment (``StockPhysicalCount.difference_qty = counted - system``), so:

    in hand = System now + (counted - System when counted)

Everything received, sold or used after the count moves System, and so moves in hand by the same amount.
Two exceptions:
* System set to an exact figure by hand after the count is a new starting point: in hand = System.
* A bill whose goods were already on the shelf when it was counted: editing, reverting or re-receiving that bill
  later changes the book, not the shelf, so those movements are left out.

``in_hand_expr`` is the only definition used by queries; ``count_effects`` replays the same rule over history to say
how much each count shows as sold or missing. ``tests/test_stock_in_hand.py`` checks that both agree.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import and_, exists, func, not_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models import CatalogItem
from app.models.stock_adjustment import StockAdjustmentLog
from app.models.stock_movement import StockMovement
from app.models.stock_physical_count import StockPhysicalCount

ZERO = Decimal(0)
_PURCHASE = "trade_purchase"
_UNDO = "undo"
# Movements that set System to an exact figure (all others add or remove a quantity).
_SET_SOURCES = ("stock_patch", "physical_update", "stock_audit")
# Damaged and sold goods left the shelf too, so they reduce in hand instead of resetting it.
_LOSS_KINDS = ("damage", "sale")


def _sets_system(m):
    return or_(
        m.movement_kind == "opening_stock",
        and_(m.source_type.in_(_SET_SOURCES), m.movement_kind.notin_(_LOSS_KINDS)),
    )


def in_hand_expr():
    """Correlated SQL value for the enclosing query's ``CatalogItem`` row. Not clamped at zero."""
    count = aliased(StockPhysicalCount)
    setter = aliased(StockMovement)
    undo = aliased(StockMovement)
    undone_log = aliased(StockAdjustmentLog)
    later = aliased(StockMovement)
    received = aliased(StockMovement)

    was_undone = (
        exists()
        .where(
            undo.item_id == setter.item_id,
            undo.source_type == _UNDO,
            undone_log.id == undo.source_id,
            # The ledger row and its log are written with the same timestamp.
            undone_log.updated_at == setter.created_at,
        )
        .correlate(setter)
    )
    reset_after_count = (
        exists()
        .where(
            setter.item_id == count.item_id,
            _sets_system(setter),
            or_(
                setter.created_at >= count.counted_at,
                # Older rows: this endpoint wrote its own count just after the movement.
                and_(
                    setter.source_type == "physical_update",
                    setter.qty_before == count.system_qty,
                    setter.qty_after == count.counted_qty,
                ),
            ),
            not_(was_undone),
        )
        .correlate(count)
    )
    on_shelf_when_counted = (
        exists()
        .where(
            received.item_id == later.item_id,
            received.source_type == _PURCHASE,
            received.source_id == later.source_id,
            received.delta_qty > 0,
            received.created_at < count.counted_at,
        )
        .correlate(later, count)
    )
    book_only = (
        select(func.coalesce(func.sum(later.delta_qty), 0))
        .where(
            later.item_id == count.item_id,
            later.source_type == _PURCHASE,
            later.created_at >= count.counted_at,
            on_shelf_when_counted,
        )
        .correlate(count)
        .scalar_subquery()
    )
    offset = (
        select(count.difference_qty - book_only)
        .where(count.item_id == CatalogItem.id, not_(reset_after_count))
        .order_by(count.counted_at.desc())
        .limit(1)
        .correlate(CatalogItem)
        .scalar_subquery()
    )
    return func.coalesce(CatalogItem.current_stock, 0) + func.coalesce(offset, 0)


async def in_hand_map(
    db: AsyncSession, business_id: uuid.UUID, item_ids: list[uuid.UUID]
) -> dict[uuid.UUID, Decimal]:
    if not item_ids:
        return {}
    r = await db.execute(
        select(CatalogItem.id, in_hand_expr()).where(
            CatalogItem.business_id == business_id, CatalogItem.id.in_(item_ids)
        )
    )
    return {iid: max(ZERO, Decimal(str(qty or 0))) for iid, qty in r.all()}


async def in_hand_qty(db: AsyncSession, business_id: uuid.UUID, item_id: uuid.UUID) -> Decimal:
    return (await in_hand_map(db, business_id, [item_id])).get(item_id, ZERO)


@dataclass(frozen=True)
class CountEffect:
    """What one count says: ``gap`` > 0 is sold or missing, < 0 is more on the shelf than expected."""

    count_id: uuid.UUID
    counted_at: datetime
    expected: Decimal
    counted: Decimal
    first: bool  # no earlier count to compare with: the gap covers everything since stock began

    @property
    def gap(self) -> Decimal:
        return self.expected - self.counted


@dataclass(frozen=True)
class Step:
    """One change to what is in hand. ``kind``: count, received, or other (corrections, recorded sales, usage)."""

    at: datetime
    kind: str
    before: Decimal
    after: Decimal
    count: CountEffect | None = None


def _utc(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _is_setter(m: StockMovement) -> bool:
    return m.movement_kind == "opening_stock" or (
        m.source_type in _SET_SOURCES and m.movement_kind not in _LOSS_KINDS
    )


async def in_hand_history(
    db: AsyncSession, business_id: uuid.UUID, item_ids: list[uuid.UUID] | None = None
) -> dict[uuid.UUID, list[Step]]:
    """Every change to in hand, oldest first. ``item_ids`` None = the whole business."""

    def scope(model):
        cond = [model.business_id == business_id]
        if item_ids is not None:
            cond.append(model.item_id.in_(item_ids))
        return cond

    if item_ids is not None and not item_ids:
        return {}
    c, m, log = StockPhysicalCount, StockMovement, StockAdjustmentLog
    counts = (await db.execute(select(c).where(*scope(c)))).scalars().all()
    moves = (await db.execute(select(m).where(*scope(m)))).scalars().all()
    undone = {
        (iid, _utc(at))
        for iid, at in (
            await db.execute(
                select(log.item_id, log.updated_at)
                .join(m, m.source_id == log.id)
                .where(m.source_type == _UNDO, *scope(m))
            )
        ).all()
    }
    # On a tie the count comes first: it recorded System as it was before the movement.
    events: dict[uuid.UUID, list[tuple[datetime, int, StockPhysicalCount | StockMovement]]] = defaultdict(list)
    for row in counts:
        events[row.item_id].append((_utc(row.counted_at), 0, row))
    for row in moves:
        events[row.item_id].append((_utc(row.created_at), 1, row))

    out: dict[uuid.UUID, list[Step]] = {}
    for iid, evs in events.items():
        evs.sort(key=lambda e: (e[0], e[1]))
        offset = ZERO
        seen_count = False
        received: set[uuid.UUID | None] = set()
        on_shelf: set[uuid.UUID | None] = set()
        steps: list[Step] = []
        for at, _, ev in evs:
            if isinstance(ev, StockPhysicalCount):
                before = max(ZERO, Decimal(ev.system_qty) + offset)
                counted = Decimal(ev.counted_qty)
                steps.append(Step(at, "count", before, counted, CountEffect(ev.id, at, before, counted, not seen_count)))
                offset = counted - Decimal(ev.system_qty)
                seen_count = True
                on_shelf = set(received)
                continue
            before = Decimal(ev.qty_before) + offset
            kind = "received" if ev.source_type in (_PURCHASE, "staff_purchase_log") else "other"
            if ev.source_type == _PURCHASE:
                if ev.source_id in on_shelf:
                    offset -= Decimal(ev.delta_qty)
                elif ev.delta_qty > 0:
                    received.add(ev.source_id)
            elif _is_setter(ev) and (iid, at) not in undone:
                offset, seen_count, on_shelf = ZERO, False, set()
            steps.append(Step(at, kind, max(ZERO, before), max(ZERO, Decimal(ev.qty_after) + offset)))
        out[iid] = steps
    return out


async def count_effects(
    db: AsyncSession, business_id: uuid.UUID, item_ids: list[uuid.UUID]
) -> dict[uuid.UUID, list[CountEffect]]:
    """Every count of these items, oldest first."""
    hist = await in_hand_history(db, business_id, item_ids)
    return {iid: [s.count for s in steps if s.count] for iid, steps in hist.items()}


async def period_reconciliation(
    db: AsyncSession, business_id: uuid.UUID, start: datetime, end: datetime
) -> dict[uuid.UUID, dict]:
    """Per item that moved or was counted in [start, end]:

    opening + received - sold + extra + other = closing.
    """
    out: dict[uuid.UUID, dict] = {}
    for iid, steps in (await in_hand_history(db, business_id)).items():
        inside = [s for s in steps if start <= s.at <= end]
        if not inside:
            continue
        row = {"opening": inside[0].before, "closing": inside[-1].after, "received": ZERO, "sold": ZERO,
               "extra": ZERO, "other": ZERO, "last_count": None}
        for s in inside:
            if s.count is None:
                row[s.kind] += s.after - s.before
                continue
            row["last_count"] = s.count
            row["sold" if s.count.gap > 0 else "extra"] += abs(s.count.gap)
        out[iid] = row
    return out
