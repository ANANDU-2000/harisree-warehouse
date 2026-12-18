"""Coarse realtime invalidation events.

Events only tell clients which surfaces to refresh. Database state remains the
source of truth.

Delivery is always in-process (this worker's SSE subscribers). With
``REALTIME_BACKEND=redis`` each event is also published to Redis and a
per-process listener forwards other workers' events to local subscribers, so
SSE works with more than one worker. Any Redis problem is swallowed: local
delivery never depends on Redis.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from collections import defaultdict, deque
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

logger = logging.getLogger(__name__)

CHANNEL_PREFIX = "hexa:rt:"
WORKER_ID = uuid.uuid4().hex

_queues: dict[uuid.UUID, set[asyncio.Queue[dict[str, Any]]]] = defaultdict(set)
_recent: dict[uuid.UUID, deque[dict[str, Any]]] = defaultdict(lambda: deque(maxlen=100))

# (channel, raw_json) -> None. None means no remote bus (memory backend / Redis down).
_remote_publish: Callable[[str, str], None] | None = None
_remote_resolved = False
_remote_retry_at = 0.0
_listener_task: asyncio.Task | None = None


def _redis_enabled() -> bool:
    from app.config import get_settings

    st = get_settings()
    return (st.realtime_backend or "memory").lower() == "redis" and bool(st.redis_url)


def _resolve_remote() -> Callable[[str, str], None] | None:
    """Lazily build the Redis publisher; retry at most every 30s after a failure."""
    global _remote_publish, _remote_resolved, _remote_retry_at
    if _remote_publish is not None:
        return _remote_publish
    if _remote_resolved and time.monotonic() < _remote_retry_at:
        return None
    _remote_resolved = True
    _remote_retry_at = time.monotonic() + 30.0
    if not _redis_enabled():
        _remote_retry_at = float("inf")
        return None
    try:
        import redis

        from app.config import get_settings

        client = redis.Redis.from_url(
            get_settings().redis_url, socket_timeout=0.25, socket_connect_timeout=0.25
        )
        client.ping()
        _remote_publish = lambda channel, raw: client.publish(channel, raw)  # noqa: E731
    except Exception:  # noqa: BLE001
        logger.warning("realtime: Redis unavailable, using in-process events only")
        _remote_publish = None
    return _remote_publish


def _deliver_local(event: dict[str, Any]) -> None:
    try:
        business_id = uuid.UUID(str(event["business_id"]))
    except (KeyError, ValueError):
        return
    _recent[business_id].append(event)
    for queue in list(_queues.get(business_id, ())):
        try:
            queue.put_nowait(event)
        except asyncio.QueueFull:
            pass


def publish_business_event(
    business_id: uuid.UUID,
    event_type: str,
    payload: dict[str, Any] | None = None,
) -> None:
    event = {
        "type": event_type,
        "business_id": str(business_id),
        "payload": payload or {},
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    _deliver_local(event)
    remote = _remote_publish or _resolve_remote()
    if remote is None:
        return
    try:
        remote(
            f"{CHANNEL_PREFIX}{business_id}",
            json.dumps({"origin": WORKER_ID, "event": event}),
        )
    except Exception:  # noqa: BLE001 - Redis outage must not fail a write request
        logger.warning("realtime: remote publish failed", exc_info=False)


def handle_remote_message(raw: str | bytes) -> None:
    """Deliver an event published by another worker (own events are skipped)."""
    try:
        envelope = json.loads(raw)
        if envelope.get("origin") == WORKER_ID:
            return
        event = envelope["event"]
        if not isinstance(event, dict) or "business_id" not in event:
            return
    except (ValueError, KeyError, TypeError, AttributeError):
        return
    _deliver_local(event)


async def _listen_forever() -> None:
    while True:
        try:
            import redis.asyncio as aioredis

            from app.config import get_settings

            client = aioredis.Redis.from_url(get_settings().redis_url)
            pubsub = client.pubsub()
            await pubsub.psubscribe(f"{CHANNEL_PREFIX}*")
            async for msg in pubsub.listen():
                if msg.get("type") == "pmessage":
                    handle_remote_message(msg["data"])
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            logger.warning("realtime: listener lost Redis, retrying", exc_info=False)
        await asyncio.sleep(2.0)


def ensure_listener() -> None:
    """Start this process's Redis listener once (no-op for the memory backend)."""
    global _listener_task
    if not _redis_enabled():
        return
    if _listener_task is None or _listener_task.done():
        _listener_task = asyncio.get_running_loop().create_task(_listen_forever())


async def subscribe_business_events(business_id: uuid.UUID):
    ensure_listener()
    queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=50)
    _queues[business_id].add(queue)
    try:
        yield queue
    finally:
        _queues[business_id].discard(queue)


def recent_business_events(
    business_id: uuid.UUID,
    *,
    limit: int = 50,
) -> list[dict[str, Any]]:
    n = max(1, min(limit, 100))
    rows = list(_recent.get(business_id, ()))
    return rows[-n:]
