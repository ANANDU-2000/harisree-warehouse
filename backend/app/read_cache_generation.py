"""Per-business generation counter that invalidates TTL read caches after trade mutations.

Shared across workers via shared_state (Redis when configured).
"""

from __future__ import annotations

import uuid

from app.services import shared_state


def bump_trade_read_caches_for_business(business_id: uuid.UUID | str) -> None:
    shared_state.incr(f"trade_gen:{business_id}")
    from app.services.app_cache import invalidate_business

    invalidate_business(business_id)


def trade_read_cache_generation(business_id: uuid.UUID | str) -> int:
    return shared_state.get_int(f"trade_gen:{business_id}")
