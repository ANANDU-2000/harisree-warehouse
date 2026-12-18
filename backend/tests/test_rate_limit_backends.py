from app.middleware.rate_limit import SlidingWindowLimiter, _MemoryBackend


class _FakeRedis:
    """Minimal sorted-set stand-in shared by two limiter instances (two 'workers')."""

    def __init__(self):
        self.z = {}

    def pipeline(self):
        outer = self

        class P:
            def __init__(self):
                self.ops = []

            def zremrangebyscore(self, k, lo, hi):
                self.ops.append(("rem", k, lo, hi))

            def zcard(self, k):
                self.ops.append(("card", k))

            def zadd(self, k, m):
                self.ops.append(("add", k, m))

            def expire(self, k, s):
                self.ops.append(("exp", k))

            def execute(self):
                out = []
                for op in self.ops:
                    if op[0] == "rem":
                        d = outer.z.setdefault(op[1], {})
                        for m in [m for m, sc in d.items() if op[2] <= sc <= op[3]]:
                            del d[m]
                        out.append(0)
                    elif op[0] == "card":
                        out.append(len(outer.z.setdefault(op[1], {})))
                    elif op[0] == "add":
                        outer.z.setdefault(op[1], {}).update(op[2])
                        out.append(1)
                    else:
                        out.append(True)
                return out

        return P()


def test_shared_backend_limits_across_workers():
    from app.middleware.rate_limit import _RedisBackend

    shared = _RedisBackend(_FakeRedis())
    a = SlidingWindowLimiter(2, 60, backend=shared)
    b = SlidingWindowLimiter(2, 60, backend=shared)
    assert a.allow("k") and b.allow("k")
    assert not a.allow("k") and not b.allow("k")


def test_backend_failure_falls_back_to_memory():
    class Boom:
        def hit(self, *a):
            raise RuntimeError("redis down")

    lim = SlidingWindowLimiter(1, 60, backend=Boom())
    assert lim.allow("k")
    assert not lim.allow("k")


def test_memory_default_without_redis():
    lim = SlidingWindowLimiter(1, 60, backend=_MemoryBackend())
    assert lim.allow("x") and not lim.allow("x")
