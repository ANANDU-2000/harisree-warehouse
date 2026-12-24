"""Items whose unit does not fit their name: "SUGAR 50 KG" kept in kg. Its price may be for a bag, so nothing may be worked out from it.

This only lists them and changes the ones a person chose. Nothing here runs by itself.
"""
from __future__ import annotations

import re
import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select

from app.models import CatalogItem
from app.models.trade_purchase import TradePurchaseLine

BAG_KG = (20, 100)
BAG_PRICE_FROM = 1000  # nothing sold here in sacks costs this much for one kg
_SIZE = re.compile(r"(\d+(?:\.\d+)?)\s*KGS?\b", re.I)


def bag_size(name: str | None) -> float | None:
    m = _SIZE.search(name or "")
    kg = float(m.group(1)) if m else 0
    return kg if BAG_KG[0] <= kg <= BAG_KG[1] else None


def unit_in_doubt(item: Any) -> bool:
    return str(item.default_unit or "").strip().lower() == "kg" and "LOOSE" not in (item.name or "").upper() and bag_size(item.name) is not None


def price_is_for(item: Any) -> str:
    return "bag" if float(item.default_landing_cost or 0) >= BAG_PRICE_FROM else "kg"


def _bag_price(price: Any, kg: float, price_is: str) -> float | None:
    p = Decimal(str(price or 0))
    return float(round(p if price_is == "bag" else p * Decimal(str(kg)), 2)) if p > 0 else None


async def _all(db: Any, business_id: uuid.UUID, ids: list[uuid.UUID] | None = None, lock: bool = False) -> tuple[list[CatalogItem], set[uuid.UUID]]:
    q = select(CatalogItem).where(CatalogItem.business_id == business_id, CatalogItem.deleted_at.is_(None), func.lower(CatalogItem.default_unit) == "kg").order_by(CatalogItem.name)
    if ids is not None:
        q = q.where(CatalogItem.id.in_(ids))
    rows = [i for i in (await db.execute(q.with_for_update() if lock else q)).scalars().all() if unit_in_doubt(i)]
    billed = set((await db.execute(select(TradePurchaseLine.catalog_item_id).where(TradePurchaseLine.catalog_item_id.in_([i.id for i in rows])).distinct())).scalars().all()) if rows else set()
    return rows, billed


def _used(i: CatalogItem, billed: set[uuid.UUID]) -> bool:
    return bool(i.current_stock) or bool(i.reorder_level) or i.id in billed


async def wrong_units(db: Any, business_id: uuid.UUID, money: bool) -> list[dict[str, Any]]:
    from app.services.stock_in_hand import in_hand_map

    rows, billed = await _all(db, business_id)
    hand = await in_hand_map(db, business_id, [i.id for i in rows]) if rows else {}
    out = []
    for i in rows:
        kg = bag_size(i.name) or 0
        out.append({
            "id": str(i.id), "name": i.name, "kg": kg, "stock": float(hand.get(i.id) or 0), "reorder": float(i.reorder_level or 0), "used": _used(i, billed) or bool(hand.get(i.id)),
            **({"price": float(i.default_landing_cost or 0) or None, "price_is": price_is_for(i), "bag_price": {k: _bag_price(i.default_landing_cost, kg, k) for k in ("bag", "kg")}} if money else {}),
        })
    return out


async def make_bags(db: Any, business_id: uuid.UUID, picks: dict[uuid.UUID, str | None], *, one: bool) -> list[dict[str, Any]]:
    """Turn the chosen items into bag items. ``picks``: item -> its saved price is for a "bag" or a "kg" (None = the likely one).
    An item in use is only changed when it was chosen alone: its stock number stays as it is and is read as bags from then on."""
    from app.routers.catalog import _apply_canonical_unit_profile, _invalidate_catalog_read_caches
    from app.services.stock_in_hand import in_hand_map

    rows, billed = await _all(db, business_id, list(picks), lock=True)
    hand = await in_hand_map(db, business_id, [i.id for i in rows]) if rows else {}
    done = []
    for i in rows:
        if not one and (_used(i, billed) or hand.get(i.id)):
            continue
        kg = bag_size(i.name) or 0
        how = picks.get(i.id) or price_is_for(i)
        was = float(i.default_landing_cost or 0) or None
        i.default_landing_cost = _bag_price(i.default_landing_cost, kg, how)
        i.default_selling_cost = _bag_price(i.default_selling_cost, kg, "bag" if float(i.default_selling_cost or 0) >= BAG_PRICE_FROM else how)
        i.default_unit = i.default_purchase_unit = "bag"
        if i.default_sale_unit:
            i.default_sale_unit = "bag"
        i.default_kg_per_bag = Decimal(str(kg))
        i.package_type = None  # it said LOOSE, which refuses bags
        i.is_loose_item, i.is_packaged_item = False, True
        _apply_canonical_unit_profile(i, "bag")
        done.append({"id": str(i.id), "name": i.name, "kg": kg, "price_was": was, "price": float(i.default_landing_cost or 0) or None})
    if done:
        await db.commit()
        _invalidate_catalog_read_caches(business_id)
    return done
