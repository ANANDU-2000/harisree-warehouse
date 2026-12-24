"""What the shop's own bills teach: who sells an item, at what price, how much and how often.

Nothing is stored: every answer is worked out from the bills, so a saved, corrected or cancelled bill counts at once.
For each question there are a few simple rules. The bills are replayed in order: each time the rule that was right most
often so far guesses the next bill, before seeing it. That gives an honest score, and the leading rule changes by itself.
"""
from __future__ import annotations

import asyncio
import uuid
from collections import Counter, defaultdict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, timedelta, timezone
from statistics import median
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Broker, CatalogItem, Supplier, TradePurchase, TradePurchaseLine
from app.services.business_time import business_tz

SKIP = ("deleted", "cancelled", "draft")
MIN_BILLS = 5  # fewer than this: facts only, no guesses
KEEP = 120  # newest bills of one item that are looked at
HALF_LIFE_DAYS = 90
ODD = 5  # a price this many times over or under the usual one is a typing mistake


@dataclass(slots=True)
class Row:
    item: uuid.UUID
    bill: uuid.UUID
    human_id: str
    day: date
    received: date | None
    supplier: uuid.UUID | None
    broker: uuid.UUID | None
    qty: float
    unit: str
    kg: float | None
    buy: float
    sell: float | None

    @property
    def base(self) -> float:
        """Price per kg when the weight is known, so 25 kg and 50 kg bags compare fairly."""
        return self.buy / self.kg if self.kg else self.buy

    @property
    def size(self) -> tuple[str, bool]:
        return ("kg", True) if self.kg else (self.unit.lower(), False)


def _f(v: Any) -> float | None:
    return float(v) if v is not None else None


async def load(db: AsyncSession, business_id: uuid.UUID, *where: Any, limit: int | None = None) -> list[Row]:
    """Real bill lines, oldest first."""
    L, P = TradePurchaseLine, TradePurchase
    q = (
        select(L.catalog_item_id, P.id, P.human_id, P.purchase_date, P.stock_committed_at, P.delivered_at, P.is_delivered, P.supplier_id, P.broker_id,
               L.qty, L.unit, L.weight_per_unit, L.kg_per_unit, L.purchase_rate, L.landing_cost, L.selling_rate, L.selling_cost)
        .join(P, P.id == L.trade_purchase_id)
        .where(P.business_id == business_id, P.status.notin_(SKIP), *where)
        .order_by(P.purchase_date.desc(), P.created_at.desc())
    )
    out = []
    for r in (await db.execute(q.limit(limit) if limit else q)).all():
        at = r[4] or (r[5] if r[6] else None)
        kg = _f(r[11]) or _f(r[12])
        unit = (r[10] or "").strip().lower()
        out.append(Row(r[0], r[1], r[2], r[3], _day(at), r[7], r[8], float(r[9] or 0), unit, kg if kg and unit not in ("kg", "") else None,
                       _f(r[13]) or _f(r[14]) or 0.0, _f(r[15]) or _f(r[16])))
    return out[::-1]


def _day(at: Any) -> date | None:
    if at is None:
        return None
    return (at if at.tzinfo else at.replace(tzinfo=timezone.utc)).astimezone(business_tz()).date()


def without_odd(rows: Sequence[Row]) -> list[Row]:
    """Leave out prices that are clearly typing mistakes."""
    good = [r for r in rows if r.buy > 0]
    by_size: dict[Any, list[float]] = defaultdict(list)
    for r in good:
        by_size[r.size].append(r.base)
    mid = {k: median(v) for k, v in by_size.items() if len(v) >= 3}
    return [r for r in good if r.size not in mid or mid[r.size] / ODD <= r.base <= mid[r.size] * ODD]


# --- the rules, and the replay that judges them -------------------------------------------------

def _fading(field: str) -> Callable[[Sequence[Row]], Any]:
    def guess(seen: Sequence[Row]) -> Any:
        now, w = seen[-1].day, Counter()
        for r in seen[-30:]:
            w[getattr(r, field)] += 0.5 ** ((now - r.day).days / HALF_LIFE_DAYS)
        return max(w, key=w.get)
    return guess


def _most(field: str) -> Callable[[Sequence[Row]], Any]:
    return lambda seen: Counter(getattr(r, field) for r in reversed(seen)).most_common(1)[0][0]


def _who_rules(field: str) -> dict[str, Callable]:
    return {"mostly_lately": _fading(field), "most_often": _most(field), "last_one": lambda seen: getattr(seen[-1], field)}


NUMBER_RULES: dict[str, Callable[[Sequence[float]], float]] = {
    "middle_of_last_5": lambda v: median(v[-5:]),
    "last_one": lambda v: v[-1],
    "carry_on": lambda v: v[-1] + (v[-1] - v[-4]) / 3 if len(v) >= 4 else v[-1],
}


def replay(seen: Sequence[Any], rules: dict[str, Callable], truth: Callable[[Any], Any], right: Callable[[Any, Any], bool], start: int = 1) -> tuple[str, int, int]:
    """(rule leading now, times right, times tried). Each guess uses only what came before it."""
    score = dict.fromkeys(rules, 0)
    hits = tried = 0
    for i in range(start, len(seen)):
        past, now = seen[:i], truth(seen[i])
        ok = {k: right(rule(past), now) for k, rule in rules.items()}
        leader = max(score, key=score.get)
        hits, tried = hits + ok[leader], tried + 1
        for k, v in ok.items():
            score[k] += v
    return max(score, key=score.get), hits, tried


def _same(a: Any, b: Any) -> bool:
    return a == b


def _within(share: float, floor: float = 0.0) -> Callable[[float, float], bool]:
    return lambda guess, real: abs(guess - real) <= max(abs(real) * share, floor)


def learn(rows: Sequence[Row]) -> dict[str, Any]:
    """Guesses for one item (or one subcategory) with their scores. Empty below MIN_BILLS."""
    rows = without_odd(rows)[-KEEP:]
    n = len({r.bill for r in rows})
    if n < MIN_BILLS:
        return {"learning": True, "bills": n, "need": MIN_BILLS}
    out: dict[str, Any] = {"learning": False, "bills": n, "score": {}}
    for field in ("supplier", "broker"):
        rules = _who_rules(field)
        name, hit, tried = replay(rows, rules, lambda r, f=field: getattr(r, f), _same)
        out[field] = rules[name](rows)
        out["score"][field] = {"rule": name, "right": hit, "of": tried}
    last = rows[-1]
    same = [r for r in rows if r.size == last.size]
    prices = [r.base for r in same]
    if len(prices) >= 3:
        name, hit, tried = replay(prices, NUMBER_RULES, float, _within(0.05))
        k, near = last.kg or 1.0, prices[-5:]
        before = median(prices[-6:-1])
        out["price"] = {"low": round(min(near) * k, 2), "high": round(max(near) * k, 2), "next": round(NUMBER_RULES[name](prices) * k, 2), "unit": last.unit,
                        "way": "up" if last.base > before * 1.02 else "down" if last.base < before * 0.98 else "same"}
        out["score"]["price"] = {"rule": name, "right": hit, "of": tried}
    qtys = [r.qty for r in rows if r.unit == last.unit]
    if len(qtys) >= 3:
        name, hit, tried = replay(qtys, NUMBER_RULES, float, _within(0.2))
        out["qty"] = {"qty": round(max(0.0, NUMBER_RULES[name](qtys))), "unit": last.unit}
        out["score"]["qty"] = {"rule": name, "right": hit, "of": tried}
    days = sorted({r.day for r in rows})
    gaps = [float((b - a).days) for a, b in zip(days, days[1:], strict=False)]
    if len(gaps) >= 3:
        name, hit, tried = replay(gaps, NUMBER_RULES, float, _within(0.3, 2))
        every = max(1, round(NUMBER_RULES[name](gaps)))
        out["every_days"], out["due_on"] = every, (days[-1] + timedelta(days=every)).isoformat()
        out["score"]["when"] = {"rule": name, "right": hit, "of": tried}
    return out


# --- answers ------------------------------------------------------------------------------------

async def people(db: AsyncSession, business_id: uuid.UUID, suppliers: set[uuid.UUID | None], brokers: set[uuid.UUID | None]) -> tuple[dict, dict]:
    async def get(M: Any, ids: set) -> dict:
        ids = {i for i in ids if i}
        if not ids:
            return {}
        rows = (await db.execute(select(M.id, M.name, M.phone).where(M.business_id == business_id, M.id.in_(ids)))).all()
        return {r[0]: {"id": str(r[0]), "name": r[1], "phone": (r[2] or "").strip() or None} for r in rows}
    return await get(Supplier, suppliers), await get(Broker, brokers)


def _show(r: Row, sup: dict, bro: dict, money: bool) -> dict[str, Any]:
    out = {"purchase_id": str(r.bill), "human_id": r.human_id, "booked": r.day.isoformat(), "received": r.received.isoformat() if r.received else None,
           "qty": r.qty, "unit": r.unit, "kg": r.kg, "supplier": sup.get(r.supplier), "broker": bro.get(r.broker)}
    return {**out, "buy": r.buy or None, "sell": r.sell} if money else out


def _pick_last(rows: Sequence[Row], supplier: uuid.UUID | None, broker: uuid.UUID | None) -> Row:
    """Same order as the price the form fills in: this supplier and broker, then this supplier, then anyone."""
    for test in ((lambda r: supplier and broker and r.supplier == supplier and r.broker == broker), (lambda r: supplier and r.supplier == supplier)):
        hit = [r for r in rows if test(r)]
        if hit:
            return hit[-1]
    return rows[-1]


async def item_memory(db: AsyncSession, business_id: uuid.UUID, item_id: uuid.UUID, *, supplier_id: uuid.UUID | None = None, broker_id: uuid.UUID | None = None, money: bool) -> dict[str, Any]:
    rows = await load(db, business_id, TradePurchaseLine.catalog_item_id == item_id, limit=KEEP)
    if not rows:
        return {"item_id": str(item_id), "last": None, "recent": [], "usual": {"learning": True, "bills": 0, "need": MIN_BILLS}}
    last, usual = _pick_last(rows, supplier_id, broker_id), learn(rows)
    recent = rows[-5:][::-1]
    good = [r for r in without_odd(rows) if r.size == last.size and r.supplier != last.supplier and (rows[-1].day - r.day).days <= HALF_LIFE_DAYS]
    newest = {r.supplier: r for r in good}  # each other supplier's latest price
    cheap = min(newest.values(), key=lambda r: r.base, default=None)
    sup, bro = await people(db, business_id, {r.supplier for r in [last, *recent, *good]} | {usual.get("supplier")}, {r.broker for r in [last, *recent]} | {usual.get("broker")})
    usual["supplier"], usual["broker"] = sup.get(usual.get("supplier")), bro.get(usual.get("broker"))
    if not money:
        usual.pop("price", None)
        usual.get("score", {}).pop("price", None)
    out = {"item_id": str(item_id), "last": _show(last, sup, bro, money), "recent": [_show(r, sup, bro, money) for r in recent], "usual": usual}
    if money and cheap and last.buy and cheap.base < last.base * 0.995:
        out["cheaper"] = {"supplier": sup.get(cheap.supplier), "buy": round(cheap.base * (last.kg or 1), 2), "unit": last.unit, "booked": cheap.day.isoformat()}
    return out


async def group_memory(db: AsyncSession, business_id: uuid.UUID, type_id: uuid.UUID) -> dict[str, Any]:
    """For an item that is new: who usually supplies its subcategory, and in which unit."""
    rows = await load(db, business_id, TradePurchaseLine.catalog_item_id.in_(select(CatalogItem.id).where(CatalogItem.business_id == business_id, CatalogItem.type_id == type_id)), limit=KEEP * 3)
    if not rows:
        return {"suppliers": [], "brokers": [], "unit": None, "bills": 0}
    bills = {(r.bill, r.supplier, r.broker) for r in rows}
    s, b = Counter(x[1] for x in bills if x[1]), Counter(x[2] for x in bills if x[2])
    sup, bro = await people(db, business_id, {k for k, _ in s.most_common(3)}, {k for k, _ in b.most_common(3)})
    return {"suppliers": [{**sup[k], "bills": n} for k, n in s.most_common(3) if k in sup], "brokers": [{**bro[k], "bills": n} for k, n in b.most_common(3) if k in bro],
            "unit": Counter(r.unit for r in rows).most_common(1)[0][0], "bills": len({x[0] for x in bills})}


async def usual_items(db: AsyncSession, business_id: uuid.UUID, *, suppliers: Sequence[uuid.UUID] = (), brokers: Sequence[uuid.UUID] = (), money: bool, limit: int = 3) -> dict[str, list[dict[str, Any]]]:
    """What each supplier or broker usually sells us: most bills first. One query for all of them."""
    ids, col = (list(suppliers), "supplier") if suppliers else (list(brokers), "broker")
    if not ids:
        return {}
    rows = await load(db, business_id, getattr(TradePurchase, f"{col}_id").in_(ids), limit=1200)
    names = dict((await db.execute(select(CatalogItem.id, CatalogItem.name).where(CatalogItem.business_id == business_id, CatalogItem.deleted_at.is_(None), CatalogItem.id.in_({r.item for r in rows})))).all()) if rows else {}
    who: dict[uuid.UUID, dict[uuid.UUID, list[Row]]] = defaultdict(lambda: defaultdict(list))
    for r in rows:
        if r.item in names:
            who[getattr(r, col)][r.item].append(r)
    out: dict[str, list[dict[str, Any]]] = {}
    for w, items in who.items():
        top = sorted(items.values(), key=lambda v: (len({r.bill for r in v}), v[-1].day), reverse=True)
        newest = max(items.values(), key=lambda v: v[-1].day)
        out[str(w)] = [{"id": str(v[-1].item), "name": names[v[-1].item], "bills": len({r.bill for r in v}), "qty": v[-1].qty, "unit": v[-1].unit, "booked": v[-1].day.isoformat(), "newest": v is newest,
                        **({"buy": v[-1].buy or None} if money else {})} for v in top[:limit]]
        if not any(x["newest"] for x in out[str(w)]):
            v = newest
            out[str(w)].append({"id": str(v[-1].item), "name": names[v[-1].item], "bills": len({r.bill for r in v}), "qty": v[-1].qty, "unit": v[-1].unit, "booked": v[-1].day.isoformat(), "newest": True, **({"buy": v[-1].buy or None} if money else {})})
    return out


_LEARNED: dict[uuid.UUID, tuple[Any, list[tuple[Row, dict[str, Any]]]]] = {}
_ITEM: dict[uuid.UUID, tuple[int, dict[str, Any]]] = {}  # one item's result, kept while its bills stay the same


async def _learn_kept(rows: list[Row]) -> dict[str, Any]:
    mark = hash(tuple((r.bill, r.day, r.supplier, r.broker, r.qty, r.unit, r.kg, r.buy) for r in rows[-KEEP:]))
    if (have := _ITEM.get(rows[0].item)) and have[0] == mark:
        return have[1]
    await asyncio.sleep(0)  # let other requests through between items
    m = learn(rows)
    _ITEM[rows[0].item] = (mark, m)
    return m


async def all_items(db: AsyncSession, business_id: uuid.UUID) -> list[tuple[Row, dict[str, Any]]]:
    """(last bill line, what was learned) of every item; worked out again only after a bill changed."""
    P = TradePurchase
    stamp = tuple((await db.execute(select(func.count(), func.max(P.updated_at), func.max(P.stock_committed_at)).where(P.business_id == business_id, P.status.notin_(SKIP)))).one())
    if (have := _LEARNED.get(business_id)) and have[0] == stamp:
        return have[1]
    out = [(rows[-1], await _learn_kept(rows)) for rows in (await _by_item(db, business_id)).values()]
    _LEARNED[business_id] = (stamp, out)
    return out


async def _by_item(db: AsyncSession, business_id: uuid.UUID) -> dict[uuid.UUID, list[Row]]:
    by: dict[uuid.UUID, list[Row]] = defaultdict(list)
    for r in await load(db, business_id, limit=20_000):
        by[r.item].append(r)
    return by


async def due(db: AsyncSession, business_id: uuid.UUID, today: date, limit: int = 5) -> list[dict[str, Any]]:
    """Items whose usual buying day has come, with none on the way. Only when the guess has been right at least half the time."""
    out = []
    for last, m in await all_items(db, business_id):
        if last.received is None:
            continue
        s = m.get("score", {}).get("when")
        if not s or s["of"] < 3 or s["right"] * 2 < s["of"]:
            continue
        late = (today - date.fromisoformat(m["due_on"])).days
        if 0 <= late <= max(14, m["every_days"]):  # long past it: they simply stopped buying it
            out.append({"item": last.item, "late": late, "since": (today - last.day).days, **m})
    if out:  # still a usual order's worth on the shelf: no hurry
        from app.services.stock_in_hand import in_hand_map

        hand = await in_hand_map(db, business_id, [x["item"] for x in out])
        out = [x for x in out if float(hand.get(x["item"]) or 0) < x.get("qty", {}).get("qty", 1e12)]
    return sorted(out, key=lambda x: -x["late"])[:limit]


async def report(db: AsyncSession, business_id: uuid.UUID) -> dict[str, Any]:
    """How well the app guesses, over all items."""
    total: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    known = learning = 0
    for _, m in await all_items(db, business_id):
        known, learning = known + (not m["learning"]), learning + m["learning"]
        for k, s in m.get("score", {}).items():
            total[k][0] += s["right"]
            total[k][1] += s["of"]
    return {"known": known, "learning": learning, "need": MIN_BILLS, "score": {k: {"right": a, "of": b} for k, (a, b) in total.items() if k != "broker" and b}, "twins": await twins(db, business_id)}


async def twins(db: AsyncSession, business_id: uuid.UUID) -> list[dict[str, Any]]:
    """Suppliers or brokers that look like one person typed twice, which would split the history."""
    from app.services.agent_purchase_card import _sounds

    out = []
    for kind, M in (("supplier", Supplier), ("broker", Broker)):
        same: dict[str, list[dict[str, str]]] = defaultdict(list)
        for i, name in (await db.execute(select(M.id, M.name).where(M.business_id == business_id))).all():
            same[" ".join(sorted(_sounds(name)))].append({"id": str(i), "name": name})
        out += [{"kind": kind, "people": v} for k, v in same.items() if k and len(v) > 1]
    return out


async def sellers(db: AsyncSession, business_id: uuid.UUID, item_ids: Sequence[uuid.UUID], *, money: bool) -> dict[str, dict[str, Any]]:
    """For search: the last purchase of each item and the (at most two) suppliers it most likely comes from. One query."""
    rows = await load(db, business_id, TradePurchaseLine.catalog_item_id.in_(item_ids), limit=1200) if item_ids else []
    if len(rows) == 1200:  # busy items filled the list: ask again for those not in it
        rows += await load(db, business_id, TradePurchaseLine.catalog_item_id.in_(set(item_ids) - {r.item for r in rows}), limit=1200)
    by: dict[uuid.UUID, list[Row]] = defaultdict(list)
    for r in rows:
        by[r.item].append(r)
    sup, bro = await people(db, business_id, {r.supplier for r in rows}, {r.broker for r in rows})
    out = {}
    for item, seen in by.items():
        out[str(item)] = {"last": _show(seen[-1], sup, bro, money), "sellers": [sup[s] for s in _likely(seen)[:2] if s in sup]}
    return out


def _likely(seen: Sequence[Row]) -> list[uuid.UUID]:
    now, w = seen[-1].day, Counter()
    for r in seen[-30:]:
        if r.supplier:
            w[r.supplier] += 0.5 ** ((now - r.day).days / HALF_LIFE_DAYS)
    return [s for s, _ in w.most_common()]


async def type_sellers(db: AsyncSession, business_id: uuid.UUID, type_ids: Sequence[uuid.UUID]) -> dict[str, list[dict[str, Any]]]:
    """Who supplies each subcategory, most likely first."""
    if not type_ids:
        return {}
    kind = dict((await db.execute(select(CatalogItem.id, CatalogItem.type_id).where(CatalogItem.business_id == business_id, CatalogItem.type_id.in_(type_ids)))).all())
    by: dict[uuid.UUID, list[Row]] = defaultdict(list)
    for r in await load(db, business_id, TradePurchaseLine.catalog_item_id.in_(kind), limit=500) if kind else []:
        by[kind[r.item]].append(r)
    sup, _ = await people(db, business_id, {r.supplier for v in by.values() for r in v}, set())
    return {str(t): [sup[s] for s in _likely(v)[:2] if s in sup] for t, v in by.items()}
