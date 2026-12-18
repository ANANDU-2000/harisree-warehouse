"""Cross-worker shared state (Redis) with an in-process fallback.

With more than one uvicorn worker, anything held in a module-level dict is invisible to the
other workers. Counters, idempotency keys and realtime fan-out go through here instead.

- REDIS_URL set and reachable  -> Redis (required in production when workers > 1).
- otherwise                    -> in-process fallback (dev, tests, single worker).
"""

from __future__ import annotations

import json
import logging
import threading
import time
from collections import defaultdict, deque
from typing import Any

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_client: Any = None
_client_resolved = False

# In-process fallback stores.
_mem_counters: dict[str, int] = defaultdict(int)
_mem_kv: dict[str, tuple[float, str]] = {}
_mem_lists: dict[str, deque[str]] = defaultdict(lambda: deque(maxlen=1000))


def _resolve_client() -> Any:
    global _client, _client_resolved
    if _client_resolved:
        return _client
    with _lock:
        if _client_resolved:
            return _client
        url = ""
        try:
            from app.config import get_settings

            url = (get_settings().redis_url or "").strip()
        except Exception:  # pragma: no cover - settings always load in app
            url = ""
        if url:
            try:
                import redis

                c = redis.Redis.from_url(
                    url,
                    socket_connect_timeout=0.5,
                    socket_timeout=1.0,
                    decode_responses=True,
                )
                c.ping()
                _client = c
                logger.info("shared_state: using Redis")
            except Exception as exc:
                _client = None
                logger.warning("shared_state: Redis unreachable (%s); using in-process fallback", exc)
        _client_resolved = True
        return _client


def set_client_for_tests(client: Any) -> None:
    """Inject a client (e.g. fakeredis) or None to force the in-process fallback."""
    global _client, _client_resolved
    with _lock:
        _client = client
        _client_resolved = True
        _mem_counters.clear()
        _mem_kv.clear()
        _mem_lists.clear()


def reset_for_tests() -> None:
    global _client, _client_resolved
    with _lock:
        _client = None
        _client_resolved = False
        _mem_counters.clear()
        _mem_kv.clear()
        _mem_lists.clear()


def backend_name() -> str:
    return "redis" if _resolve_client() is not None else "memory"


def redis_url() -> str:
    from app.config import get_settings

    return (get_settings().redis_url or "").strip()


def incr(key: str) -> int:
    c = _resolve_client()
    if c is not None:
        try:
            return int(c.incr(f"hexa:{key}"))
        except Exception as exc:
            logger.warning("shared_state.incr failed: %s", exc)
    with _lock:
        _mem_counters[key] += 1
        return _mem_counters[key]


def get_int(key: str) -> int:
    c = _resolve_client()
    if c is not None:
        try:
            v = c.get(f"hexa:{key}")
            return int(v) if v is not None else 0
        except Exception as exc:
            logger.warning("shared_state.get_int failed: %s", exc)
    with _lock:
        return _mem_counters.get(key, 0)


def set_value(key: str, value: str, ttl_s: float, *, only_if_absent: bool = False) -> bool:
    """Store a string with TTL. Returns False when only_if_absent and the key already exists."""
    c = _resolve_client()
    if c is not None:
        try:
            ok = c.set(f"hexa:{key}", value, ex=max(1, int(ttl_s)), nx=only_if_absent)
            return bool(ok)
        except Exception as exc:
            logger.warning("shared_state.set_value failed: %s", exc)
    now = time.monotonic()
    with _lock:
        row = _mem_kv.get(key)
        if only_if_absent and row is not None and row[0] > now:
            return False
        _mem_kv[key] = (now + ttl_s, value)
        return True


def get_value(key: str) -> str | None:
    c = _resolve_client()
    if c is not None:
        try:
            return c.get(f"hexa:{key}")
        except Exception as exc:
            logger.warning("shared_state.get_value failed: %s", exc)
    with _lock:
        row = _mem_kv.get(key)
        if row is None:
            return None
        if row[0] <= time.monotonic():
            _mem_kv.pop(key, None)
            return None
        return row[1]


def delete_value(key: str) -> None:
    c = _resolve_client()
    if c is not None:
        try:
            c.delete(f"hexa:{key}")
            return
        except Exception as exc:
            logger.warning("shared_state.delete_value failed: %s", exc)
    with _lock:
        _mem_kv.pop(key, None)


def push_capped(key: str, item: dict[str, Any], cap: int) -> None:
    raw = json.dumps(item, default=str)
    c = _resolve_client()
    if c is not None:
        try:
            pipe = c.pipeline()
            pipe.rpush(f"hexa:{key}", raw)
            pipe.ltrim(f"hexa:{key}", -cap, -1)
            pipe.execute()
            return
        except Exception as exc:
            logger.warning("shared_state.push_capped failed: %s", exc)
    with _lock:
        dq = _mem_lists[key]
        dq.append(raw)
        while len(dq) > cap:
            dq.popleft()


def read_list_tail(key: str, n: int) -> list[dict[str, Any]]:
    c = _resolve_client()
    rows: list[str]
    if c is not None:
        try:
            rows = list(c.lrange(f"hexa:{key}", -n, -1))
            return [json.loads(r) for r in rows]
        except Exception as exc:
            logger.warning("shared_state.read_list_tail failed: %s", exc)
    with _lock:
        rows = list(_mem_lists.get(key, ()))[-n:]
    return [json.loads(r) for r in rows]


def publish(channel: str, item: dict[str, Any]) -> bool:
    """Publish to Redis pub/sub. Returns False when no Redis (caller delivers locally)."""
    c = _resolve_client()
    if c is None:
        return False
    try:
        c.publish(f"hexa:{channel}", json.dumps(item, default=str))
        return True
    except Exception as exc:
        logger.warning("shared_state.publish failed: %s", exc)
        return False


def claim_job_run(name: str, window_s: int) -> bool:
    """True for exactly one worker per time window. Guards scheduled jobs and hourly loops,
    which every uvicorn worker starts, so they run once instead of once per worker."""
    bucket = int(time.time() // max(1, window_s))
    return set_value(f"job:{name}:{bucket}", "1", window_s, only_if_absent=True)
