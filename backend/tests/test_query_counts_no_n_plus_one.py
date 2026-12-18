"""Perf guard: list endpoints must not issue one query per row (N+1).

Counts SQL statements for the same endpoint with few and with many rows; the count may not
grow with the number of rows (small slack allowed for pagination/ordering variants).
"""
import uuid

from fastapi.testclient import TestClient
from sqlalchemy import event

from app.database import engine
from app.main import app
from tests.test_home_stock_counts_agree import _setup as _setup_supplier_category
from tests.test_stock_alerts_summary import _create_piece_item, _owner_headers

client = TestClient(app)


class _Counter:
    def __init__(self):
        self.n = 0

    def __enter__(self):
        self._sync = engine.sync_engine
        event.listen(self._sync, "before_cursor_execute", self._hook)
        return self

    def __exit__(self, *exc):
        event.remove(self._sync, "before_cursor_execute", self._hook)

    def _hook(self, *args, **kwargs):
        self.n += 1


def _count(h, url, **params):
    with _Counter() as c:
        r = client.get(url, headers=h, params=params)
    assert r.status_code == 200, r.text
    return c.n


def test_stock_list_and_catalog_lists_do_not_scale_with_row_count():
    h, bid = _owner_headers()
    sid, cat_id = _setup_supplier_category(h, bid)
    for i in range(3):
        _create_piece_item(h, bid, sid, name=f"QC small {i}", cat_id=cat_id)

    urls = {
        "stock list": (f"/v1/businesses/{bid}/stock/list", {"per_page": 100}),
        "catalog items": (f"/v1/businesses/{bid}/catalog-items", {}),
        "suppliers": (f"/v1/businesses/{bid}/suppliers", {}),
        "alerts summary": (f"/v1/businesses/{bid}/stock/alerts/summary", {}),
    }
    few = {k: _count(h, u, **p) for k, (u, p) in urls.items()}

    for i in range(25):
        _create_piece_item(h, bid, sid, name=f"QC many {i}", cat_id=cat_id)
    many = {k: _count(h, u, **p) for k, (u, p) in urls.items()}

    assert all(n > 0 for n in few.values()), few  # the counter really sees SQL
    print('QUERY COUNTS', few, many)
    for k in urls:
        assert many[k] <= few[k] + 3, f"{k}: {few[k]} queries for 3 rows but {many[k]} for 28 rows (N+1?)"


def test_purchase_list_reports_and_home_overview_do_not_scale_with_purchases():
    from datetime import date, timedelta

    from tests.test_home_period_purchases import _create
    from tests.test_staff_financial_redaction import _owner_and_business

    h, bid = _owner_and_business()
    today = date.today()
    for i in range(3):
        _create(h, bid, today - timedelta(days=i), qty=10 + i)

    base = f"/v1/businesses/{bid}"
    rng = {"from": (today - timedelta(days=60)).isoformat(), "to": today.isoformat()}
    urls = {
        "purchases list": (f"{base}/trade-purchases", {"limit": 50}),
        "purchases list+lines": (f"{base}/trade-purchases", {"limit": 50, "include_lines": True}),
        "home overview": (f"{base}/reports/home-overview", {**rng, "compact": True, "shell_bundle": True}),
        "trade summary": (f"{base}/reports/trade-summary", rng),
        "delivery pipeline": (f"{base}/trade-purchases/delivery-pipeline", {}),
    }
    few = {k: _count(h, u, **p) for k, (u, p) in urls.items()}
    for i in range(3, 20):
        _create(h, bid, today - timedelta(days=i % 40), qty=10 + i)
    many = {k: _count(h, u, **p) for k, (u, p) in urls.items()}
    print("QUERY COUNTS (purchases)", few, many)
    assert all(n > 0 for n in few.values()), few
    for k in urls:
        assert many[k] <= few[k] + 3, f"{k}: {few[k]} queries for 3 purchases but {many[k]} for 20 (N+1?)"
