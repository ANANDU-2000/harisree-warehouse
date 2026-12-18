"""C6b: realtime hub works per-process by default and fans out across workers via Redis."""

import asyncio
import json
import uuid

import pytest

from app.services import realtime_events as rt


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    rt._queues.clear()
    rt._recent.clear()
    monkeypatch.setattr(rt, "_remote_publish", None)
    yield
    rt._queues.clear()
    rt._recent.clear()


def _subscribe(bid):
    q: asyncio.Queue = asyncio.Queue(maxsize=50)
    rt._queues[bid].add(q)
    return q


def test_memory_default_delivers_locally():
    bid = uuid.uuid4()
    q = _subscribe(bid)
    rt.publish_business_event(bid, "stock.changed", {"x": 1})
    assert q.get_nowait()["type"] == "stock.changed"
    assert rt.recent_business_events(bid)[-1]["payload"] == {"x": 1}


def test_publish_also_sends_to_remote_and_keeps_local():
    bid = uuid.uuid4()
    sent = []
    rt._remote_publish = lambda channel, raw: sent.append((channel, json.loads(raw)))
    q = _subscribe(bid)
    rt.publish_business_event(bid, "stock.changed")
    assert q.get_nowait()["type"] == "stock.changed"
    assert len(sent) == 1
    channel, envelope = sent[0]
    assert channel == f"hexa:rt:{bid}"
    assert envelope["origin"] == rt.WORKER_ID
    assert envelope["event"]["type"] == "stock.changed"


def test_remote_failure_never_breaks_local_delivery():
    bid = uuid.uuid4()

    def boom(channel, raw):
        raise ConnectionError("redis down")

    rt._remote_publish = boom
    q = _subscribe(bid)
    rt.publish_business_event(bid, "stock.changed")  # must not raise
    assert q.get_nowait()["type"] == "stock.changed"


def test_message_from_other_worker_is_delivered_once():
    bid = uuid.uuid4()
    q = _subscribe(bid)
    event = {"type": "purchase.updated", "business_id": str(bid), "payload": {}, "created_at": "t"}
    raw = json.dumps({"origin": "other-worker", "event": event})
    rt.handle_remote_message(raw)
    assert q.get_nowait()["type"] == "purchase.updated"
    assert q.empty()
    assert rt.recent_business_events(bid)[-1]["type"] == "purchase.updated"


def test_own_message_is_ignored_to_avoid_duplicates():
    bid = uuid.uuid4()
    q = _subscribe(bid)
    event = {"type": "x", "business_id": str(bid), "payload": {}, "created_at": "t"}
    rt.handle_remote_message(json.dumps({"origin": rt.WORKER_ID, "event": event}))
    assert q.empty()


def test_garbage_message_is_ignored():
    rt.handle_remote_message("not json")
    rt.handle_remote_message(json.dumps({"origin": "o", "event": {"no": "business"}}))
