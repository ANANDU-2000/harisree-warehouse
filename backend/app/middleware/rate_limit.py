"""Simple in-process sliding-window rate limiter for OTP and similar endpoints."""

from __future__ import annotations

import time
from collections import defaultdict
from threading import Lock


class _MemoryBackend:
    """Per-process sliding window (local dev, tests, single worker)."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._buckets: dict[str, list[float]] = defaultdict(list)

    def hit(self, key: str, max_requests: int, window_seconds: float) -> bool:
        now = time.monotonic()
        with self._lock:
            bucket = self._buckets[key]
            cutoff = now - window_seconds
            while bucket and bucket[0] < cutoff:
                bucket.pop(0)
            if len(bucket) >= max_requests:
                return False
            bucket.append(now)
            return True


class _RedisBackend:
    """Shared sliding window (sorted set per key) so limits hold across workers."""

    def __init__(self, client) -> None:
        self._client = client

    def hit(self, key: str, max_requests: int, window_seconds: float) -> bool:
        now = time.time()
        rkey = f"rl:{key}"
        pipe = self._client.pipeline()
        pipe.zremrangebyscore(rkey, 0, now - window_seconds)
        pipe.zcard(rkey)
        _, count = pipe.execute()
        if count >= max_requests:
            return False
        pipe = self._client.pipeline()
        pipe.zadd(rkey, {f"{now}:{id(pipe)}:{count}": now})
        pipe.expire(rkey, int(window_seconds) + 1)
        pipe.execute()
        return True


_shared_backend = None
_shared_backend_loaded = False


def _get_shared_backend():
    """Redis backend when RATE_LIMIT_BACKEND=redis and reachable, else None."""
    global _shared_backend, _shared_backend_loaded
    if _shared_backend_loaded:
        return _shared_backend
    _shared_backend_loaded = True
    from app.config import get_settings

    st = get_settings()
    if (st.rate_limit_backend or "memory").lower() != "redis" or not st.redis_url:
        return None
    try:
        import redis

        client = redis.Redis.from_url(
            st.redis_url, socket_timeout=0.25, socket_connect_timeout=0.25
        )
        client.ping()
        _shared_backend = _RedisBackend(client)
    except Exception:  # noqa: BLE001 - fall back to in-process limiting
        _shared_backend = None
    return _shared_backend


class SlidingWindowLimiter:
    def __init__(self, max_requests: int, window_seconds: float = 60.0, backend=None) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._memory = _MemoryBackend()
        self._backend = backend

    def reset(self) -> None:
        self._memory = _MemoryBackend()

    def allow(self, key: str) -> bool:
        backend = self._backend or _get_shared_backend()
        if backend is not None:
            try:
                return backend.hit(key, self.max_requests, self.window_seconds)
            except Exception:  # noqa: BLE001 - Redis outage must not block logins
                pass
        return self._memory.hit(key, self.max_requests, self.window_seconds)


def client_ip(request) -> str:
    """Caller IP for rate limiting that a client cannot spoof.

    The leftmost X-Forwarded-For entry is attacker-controlled, so it is never
    used. With N trusted proxies we take the entry N hops from the right (the
    address the outermost trusted proxy actually saw); with N == 0 we ignore
    the header and use the socket peer.
    """
    from app.config import get_settings

    st = get_settings()
    n = st.trusted_proxy_count
    if n is None:
        n = 1 if st.app_env.lower() == "production" else 0
    peer = request.client.host if request.client else "unknown"
    if n <= 0:
        return peer
    parts = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
    if len(parts) >= n:
        return parts[-n]
    return peer
