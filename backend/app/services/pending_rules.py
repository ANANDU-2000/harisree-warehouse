"""One place for the 'stale pending' rule shared by Home, the delivery pipeline and Stock."""
from __future__ import annotations
from app.services.business_time import business_today

from datetime import date, timedelta

STALE_PENDING_DAYS = 30


def stale_pending_cutoff(today: date | None = None) -> date:
    """Undelivered bills dated before this day are 'stale' (clean-up list), not live pending."""
    return (today or business_today()) - timedelta(days=STALE_PENDING_DAYS)
