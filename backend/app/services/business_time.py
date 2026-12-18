"""The business works in one local timezone (default India). Server timestamps are UTC, so a
"day" or "period" filter must be converted to UTC bounds of the BUSINESS day. Using UTC midnights
put an entry made at 01:00 IST into the previous day's period."""
from __future__ import annotations

from datetime import date, datetime, time, timezone
from zoneinfo import ZoneInfo

from app.config import get_settings


def business_tz() -> ZoneInfo:
    try:
        return ZoneInfo(get_settings().business_timezone)
    except Exception:  # bad name in env: fall back rather than break every list
        return ZoneInfo("Asia/Kolkata")


def business_today() -> date:
    return datetime.now(business_tz()).date()


def day_start_utc(d: date) -> datetime:
    return datetime.combine(d, time.min, tzinfo=business_tz()).astimezone(timezone.utc)


def day_end_utc(d: date) -> datetime:
    return datetime.combine(d, time.max, tzinfo=business_tz()).astimezone(timezone.utc)
