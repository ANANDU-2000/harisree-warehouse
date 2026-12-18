"""Multi-worker safety: state written by one uvicorn worker must be seen by the others.

Each "worker" is simulated by its own Redis client sharing one fakeredis server, while the
in-process caches in this test process play the role of one worker's local memory.
"""

from __future__ import annotations

import uuid

import fakeredis
import pytest

from app.services import app_cache, shared_state
from app.services import trade_purchase_service as tps


@pytest.fixture()
def server():
    srv = fakeredis.FakeServer()
    shared_state.set_client_for_tests(fakeredis.FakeRedis(server=srv, decode_responses=True))
    app_cache.clear_all_caches_for_tests()
    yield srv
    shared_state.reset_for_tests()
    app_cache.clear_all_caches_for_tests()


def _other_worker(srv) -> fakeredis.FakeRedis:
    return fakeredis.FakeRedis(server=srv, decode_responses=True)


def test_cache_invalidated_by_write_on_other_worker(server):
    biz = uuid.uuid4()
    key = app_cache.stock_list_cache_key(biz, {"q": "rice"})
    app_cache.set_cached(key, {"rows": [1]}, 60)
    assert app_cache.get_cached(key, 60) == {"rows": [1]}

    # Worker B handles a stock write: it bumps the shared epoch (its own local cache is separate).
    _other_worker(server).incr(f"hexa:cache_epoch:{biz}")

    assert app_cache.get_cached(key, 60) is None


def test_cache_unaffected_by_other_business(server):
    biz, other = uuid.uuid4(), uuid.uuid4()
    key = app_cache.stock_list_cache_key(biz, {})
    app_cache.set_cached(key, "v", 60)
    app_cache.invalidate_business(other)
    assert app_cache.get_cached(key, 60) == "v"


def test_trade_generation_shared(server):
    from app.read_cache_generation import (
        bump_trade_read_caches_for_business,
        trade_read_cache_generation,
    )

    biz = uuid.uuid4()
    before = trade_read_cache_generation(biz)
    _other_worker(server).incr(f"hexa:trade_gen:{biz}")
    assert trade_read_cache_generation(biz) == before + 1
    bump_trade_read_caches_for_business(biz)
    assert trade_read_cache_generation(biz) == before + 2


def test_idempotency_key_seen_across_workers(server):
    biz, pid = uuid.uuid4(), uuid.uuid4()
    assert tps.reserve_idempotency_key(biz, "k1") is True
    # A retry landing on worker B while A is still saving must not create a second purchase.
    assert tps.reserve_idempotency_key(biz, "k1") is False
    assert tps.lookup_idempotency_purchase_id(biz, "k1") is None
    tps.remember_idempotency_purchase_id(biz, "k1", pid)
    raw = _other_worker(server).get(f"hexa:idem_purchase:{biz}:k1")
    assert raw == str(pid)
    assert tps.lookup_idempotency_purchase_id(biz, "k1") == pid


def test_idempotency_released_on_failure(server):
    biz = uuid.uuid4()
    assert tps.reserve_idempotency_key(biz, "k2")
    tps.release_idempotency_key(biz, "k2")
    assert tps.reserve_idempotency_key(biz, "k2")


def test_scheduled_job_runs_once_across_workers(server):
    assert shared_state.claim_job_run("nightly_backup", 600) is True
    assert shared_state.claim_job_run("nightly_backup", 600) is False


def test_barcode_cache_dropped_after_write(server):
    from app.routers.stock import stock_barcode as sb

    biz = uuid.uuid4()
    sb._barcode_lookup_cache.clear()
    sb._barcode_lookup_cache_set(biz, "890123", {"current_stock": 5})
    assert sb._barcode_lookup_cache_get(biz, "890123") == {"current_stock": 5}
    app_cache.invalidate_business(biz)  # e.g. physical count saved on another worker
    assert sb._barcode_lookup_cache_get(biz, "890123") is None
