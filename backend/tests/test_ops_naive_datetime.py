from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from app.routers.operations import _days_since_last_purchase_ops


def test_days_since_last_purchase_handles_naive_and_aware():
    now = datetime.now(timezone.utc)
    naive = SimpleNamespace(last_purchase_at=(now - timedelta(days=10)).replace(tzinfo=None))
    aware = SimpleNamespace(last_purchase_at=now - timedelta(days=10))
    assert _days_since_last_purchase_ops(naive) in (9, 10)
    assert _days_since_last_purchase_ops(aware) in (9, 10)
    assert _days_since_last_purchase_ops(SimpleNamespace(last_purchase_at=None)) is None
