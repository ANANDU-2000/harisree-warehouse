"""Staff must not read financial report endpoints (profit, landing/selling cost, supplier totals)."""

import pytest

from tests.test_staff_financial_redaction import (
    _catalog_item_id,
    _owner_and_business,
    _staff_headers,
    client,
)

RANGE = {"from": "2026-05-01", "to": "2026-05-31"}
FINANCIAL_ENDPOINTS = [
    "trade-supplier-broker-map",
    "trade-daily-profit",
    "trade-items",
    "trade-suppliers",
    "trade-categories",
    "trade-types",
    "period-comparison",
]


@pytest.fixture(scope="module")
def world():
    h, bid = _owner_and_business()
    item_id, sid = _catalog_item_id(h, bid)
    pr = client.post(
        f"/v1/businesses/{bid}/trade-purchases",
        headers=h,
        json={
            "supplier_id": sid,
            "purchase_date": "2026-05-15",
            "lines": [
                {
                    "catalog_item_id": item_id,
                    "item_name": "SUGAR 50KG",
                    "qty": "10",
                    "unit": "bag",
                    "landing_cost": "2750",
                    "selling_cost": "3000",
                    "kg_per_unit": "50",
                    "landing_cost_per_kg": "55",
                }
            ],
        },
    )
    assert pr.status_code == 201, pr.text
    return h, _staff_headers(h, bid), bid, item_id


@pytest.mark.parametrize("path", FINANCIAL_ENDPOINTS)
def test_staff_gets_403_owner_still_works(world, path):
    owner_h, staff_h, bid, _ = world
    url = f"/v1/businesses/{bid}/reports/{path}"
    assert client.get(url, headers=staff_h, params=RANGE).status_code == 403
    assert client.get(url, headers=owner_h, params=RANGE).status_code == 200


def test_staff_cannot_read_item_report(world):
    owner_h, staff_h, bid, item_id = world
    url = f"/v1/businesses/{bid}/reports/item/{item_id}"
    assert client.get(url, headers=staff_h, params=RANGE).status_code == 403
    assert client.get(url, headers=owner_h, params=RANGE).status_code == 200


def _member_headers(owner_h, bid, role):
    import uuid

    suffix = uuid.uuid4().hex[:8]
    digits = f"{int(suffix, 16) % 100000000:08d}"
    email = f"{role}{suffix}@test.hexa.local"
    cr = client.post(
        f"/v1/businesses/{bid}/users",
        headers=owner_h,
        json={"full_name": f"{role} user", "phone": f"98{digits}", "email": email, "role": role, "password": "staffpass12"},
    )
    assert cr.status_code == 201, cr.text
    login = client.post(
        "/v1/auth/login", json={"email": email, "password": "staffpass12"}
    )
    assert login.status_code == 200, login.text
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


@pytest.mark.parametrize("role", ["admin", "manager"])
@pytest.mark.parametrize("path", FINANCIAL_ENDPOINTS)
def test_admin_and_manager_keep_report_access(world, role, path):
    owner_h, _staff, bid, _ = world
    h = _member_headers(owner_h, bid, role)
    r = client.get(f"/v1/businesses/{bid}/reports/{path}", headers=h, params=RANGE)
    assert r.status_code == 200, f"{role} {path}: {r.status_code} {r.text[:120]}"
