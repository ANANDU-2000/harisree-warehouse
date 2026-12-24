"""How much AI a shop may use, and how much it has used. Costs are our own estimate; Google's bill is the real figure."""
from __future__ import annotations

import calendar
import uuid
from datetime import date
from typing import Any

from sqlalchemy import func, select

from app.config import get_settings
from app.models import Membership, User
from app.models.learning import BusinessSetting
from app.models.owner_ops import AiUsageLog
from app.services.business_time import business_today, day_start_utc

KEY = "ai_limits"
MONTH_RUPEES = 12_000
WARN_AT = 0.8
LIVE = "live_voice"


async def limits(db: Any, business_id: uuid.UUID) -> dict[str, int]:
    row = await db.get(BusinessSetting, (business_id, KEY))
    saved = row.value if row else {}
    return {"minutes_per_day": int(saved.get("minutes_per_day", get_settings().live_voice_minutes_per_day)), "rupees_per_month": int(saved.get("rupees_per_month", MONTH_RUPEES))}


async def set_limits(db: Any, business_id: uuid.UUID, value: dict[str, int]) -> None:
    row = await db.get(BusinessSetting, (business_id, KEY))
    if row:
        row.value = value
    else:
        db.add(BusinessSetting(business_id=business_id, key=KEY, value=value))
    await db.commit()


async def month_rupees(db: Any, business_id: uuid.UUID, today: date | None = None) -> float:
    first = (today or business_today()).replace(day=1)
    q = select(func.coalesce(func.sum(AiUsageLog.cost_estimate_paise), 0)).where(AiUsageLog.business_id == business_id, AiUsageLog.created_at >= day_start_utc(first))
    return int((await db.execute(q)).scalar_one()) / 100


async def month_left(db: Any, business_id: uuid.UUID) -> bool:
    """May live talk go on this month? Tells the owner once at 80% and once at the limit."""
    cap = (await limits(db, business_id))["rupees_per_month"]
    used = await month_rupees(db, business_id)
    if used >= cap * WARN_AT:
        await _tell_owner(db, business_id, used, cap)
    return used < cap


async def _tell_owner(db: Any, business_id: uuid.UUID, used: float, cap: int) -> None:
    from app.services.notification_emitter import PRIORITY_HIGH, emit_notification

    full = used >= cap
    who = (await db.execute(select(Membership.user_id).where(Membership.business_id == business_id, Membership.role.in_(("owner", "admin"))))).scalars().all()
    await emit_notification(
        db, business_id=business_id, user_ids=list(who), kind="ai_limit", priority=PRIORITY_HIGH,
        title="Live talk is paused until next month" if full else "AI use is at 80% of the monthly limit",
        body=f"About ₹{used:,.0f} of ₹{cap:,} used. Typing, tips and the guide go on. You can change the limit in Settings, AI usage.",
        dedupe_key=f"ai_limit:{'full' if full else 'warn'}:{business_today():%Y-%m}:{cap}", action_route="/settings/ai-usage",
    )
    await db.commit()


async def usage(db: Any, business_id: uuid.UUID, user_id: uuid.UUID, *, everyone: bool) -> dict[str, Any]:
    today = business_today()
    first, now = day_start_utc(today.replace(day=1)), day_start_utc(today)
    U = AiUsageLog
    live = U.feature == LIVE
    lim = await limits(db, business_id)

    async def talk(since: Any, *where: Any) -> dict[str, int]:
        q = select(U.endpoint, func.coalesce(func.sum(U.latency_ms), 0)).where(live, U.business_id == business_id, U.created_at >= since, *where).group_by(U.endpoint)
        return {r[0].removeprefix("live:"): round(int(r[1]) / 60_000, 1) for r in (await db.execute(q)).all()}

    me = str(user_id)
    out: dict[str, Any] = {"limits": lim, "me": {"today": (await talk(now, U.endpoint == f"live:{me}")).get(me, 0), "month": (await talk(first, U.endpoint == f"live:{me}")).get(me, 0)}}
    if not everyone:
        return out
    day, month = await talk(now), await talk(first)
    names = (await db.execute(select(User.id, User.name, User.email, Membership.role).join(Membership, Membership.user_id == User.id).where(Membership.business_id == business_id))).all()
    out["people"] = sorted(({"id": str(i), "name": n or e, "role": r, "today": day.get(str(i), 0), "month": month.get(str(i), 0)} for i, n, e, r in names), key=lambda p: (-p["month"], p["name"]))

    async def asked(since: Any) -> int:
        return int((await db.execute(select(func.count()).select_from(U).where(~live, U.business_id == business_id, U.created_at >= since))).scalar_one())

    async def cost(since: Any, *where: Any) -> float:
        return int((await db.execute(select(func.coalesce(func.sum(U.cost_estimate_paise), 0)).where(U.business_id == business_id, U.created_at >= since, *where))).scalar_one()) / 100

    spent = await cost(first)
    out["questions"] = {"today": await asked(now), "month": await asked(first)}
    out["rupees"] = {"today": await cost(now), "month": spent, "talk": await cost(first, live), "month_end": round(spent / today.day * calendar.monthrange(today.year, today.month)[1])}
    return out
