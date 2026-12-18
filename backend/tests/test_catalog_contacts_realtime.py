"""E5: edits to items, categories, suppliers and brokers must reach other open sessions."""

import re
import uuid

import pytest

from app.services import realtime_events as rt
from app.services.realtime_write_events import event_for_write
from tests.test_staff_financial_redaction import _owner_and_business, client


@pytest.mark.parametrize(
    "method,path,expected",
    [
        ("POST", "/v1/businesses/{b}/item-categories", ("catalog.changed", "category")),
        ("PATCH", "/v1/businesses/{b}/item-categories/{i}", ("catalog.changed", "category")),
        ("POST", "/v1/businesses/{b}/item-categories/{i}/category-types", ("catalog.changed", "category")),
        ("POST", "/v1/businesses/{b}/catalog-items", ("catalog.changed", "item")),
        ("PATCH", "/v1/businesses/{b}/catalog-items/{i}/barcode", ("catalog.changed", "item")),
        ("DELETE", "/v1/businesses/{b}/catalog-items/{i}", ("catalog.changed", "item")),
        ("POST", "/v1/businesses/{b}/catalog/items/bulk-archive", ("catalog.changed", "item")),
        ("PATCH", "/v1/businesses/{b}/catalog/items/bulk-reorder", ("catalog.changed", "item")),
        ("POST", "/v1/businesses/{b}/suppliers", ("contacts.changed", "supplier")),
        ("PATCH", "/v1/businesses/{b}/suppliers/{i}", ("contacts.changed", "supplier")),
        ("POST", "/v1/businesses/{b}/brokers", ("contacts.changed", "broker")),
        ("DELETE", "/v1/businesses/{b}/brokers/{i}", ("contacts.changed", "broker")),
    ],
)
def test_event_for_write_maps_routes(method, path, expected):
    b, i = str(uuid.uuid4()), str(uuid.uuid4())
    ev = event_for_write(method, path.format(b=b, i=i))
    assert ev is not None, path
    assert (ev.type, ev.entity) == expected
    assert ev.business_id == uuid.UUID(b)


@pytest.mark.parametrize(
    "method,path",
    [
        ("GET", "/v1/businesses/{b}/suppliers"),
        ("POST", "/v1/businesses/{b}/trade-purchases"),  # purchases publish their own events
        ("POST", "/v1/businesses/{b}/stock/{i}/physical-count"),
        ("POST", "/v1/auth/login"),
    ],
)
def test_event_for_write_ignores_other_routes(method, path):
    assert event_for_write(method, path.format(b=str(uuid.uuid4()), i=str(uuid.uuid4()))) is None


def test_successful_write_publishes_and_failed_write_does_not():
    h, bid = _owner_and_business()
    rt._recent.clear()
    r = client.post(f"/v1/businesses/{bid}/item-categories", headers=h, json={"name": f"E5{uuid.uuid4().hex[:5]}"})
    assert r.status_code == 201
    types = [e["type"] for e in rt.recent_business_events(uuid.UUID(bid))]
    assert "catalog.changed" in types, types

    rt._recent.clear()
    bad = client.post(f"/v1/businesses/{bid}/item-categories", headers=h, json={"name": ""})
    assert bad.status_code == 422
    assert rt.recent_business_events(uuid.UUID(bid)) == []
