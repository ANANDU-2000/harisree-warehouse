"""Regression tests for UX & Permission bugs U3, U4, U6, U7, U9, U12.

U3: Admin lifecycle actions (dispatch, revert, delete, lifecycle).
U4: Admin parity with manager on trade-summary, trade-dashboard-snapshot, active-sessions.
U6: Staff lack purchase_edit by default (server-side least-privilege verification).
U7: Real server enforcement of reports_access, analytics_access, user_manage, delete_access.
U9: Confirmation of absence for dead client endpoints.
U12: Staff blocked from write endpoints for suppliers, brokers, categories, and catalog items.
"""

import uuid
from datetime import date
import pytest
from fastapi.testclient import TestClient

from app.main import app
from tests.test_staff_financial_redaction import (
    _catalog_item_id,
    _owner_and_business,
    _staff_headers,
    client,
)

RANGE = {"from": "2026-05-01", "to": "2026-05-31"}


def _create_member(owner_h, bid, role):
    suffix = uuid.uuid4().hex[:8]
    digits = f"{int(suffix, 16) % 100000000:08d}"
    email = f"{role}{suffix}@test.hexa.local"
    cr = client.post(
        f"/v1/businesses/{bid}/users",
        headers=owner_h,
        json={
            "full_name": f"{role} User",
            "phone": f"98{digits}",
            "email": email,
            "role": role,
            "password": "pass123456",
        },
    )
    assert cr.status_code == 201, cr.text
    user_id = cr.json()["user"]["id"]
    login = client.post(
        "/v1/auth/login", json={"email": email, "password": "pass123456"}
    )
    assert login.status_code == 200, login.text
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    return user_id, headers


def _create_purchase(owner_h, bid, item_id, supplier_id):
    pr = client.post(
        f"/v1/businesses/{bid}/trade-purchases",
        headers=owner_h,
        json={
            "supplier_id": supplier_id,
            "purchase_date": "2026-05-15",
            "lines": [
                {
                    "catalog_item_id": item_id,
                    "item_name": "RICE 25KG",
                    "qty": "20",
                    "unit": "bag",
                    "landing_cost": "1500",
                    "selling_cost": "1800",
                    "kg_per_unit": "25",
                    "landing_cost_per_kg": "60",
                }
            ],
        },
    )
    assert pr.status_code == 201, pr.text
    return pr.json()["id"]


# --- U3 Regression Tests ---

def test_u3_admin_dispatch_revert_lifecycle_delete():
    owner_h, bid = _owner_and_business()
    item_id, sid = _catalog_item_id(owner_h, bid)
    _, admin_h = _create_member(owner_h, bid, "admin")

    # Purchase 1: test admin dispatch and lifecycle transition
    p1 = _create_purchase(owner_h, bid, item_id, sid)
    disp = client.post(
        f"/v1/businesses/{bid}/trade-purchases/{p1}/dispatch",
        headers=admin_h,
        json={"notes": "Dispatched by admin"},
    )
    assert disp.status_code == 200, f"Admin dispatch failed: {disp.text}"
    assert disp.json()["delivery_status"] == "dispatched"

    lc = client.post(
        f"/v1/businesses/{bid}/trade-purchases/{p1}/lifecycle",
        headers=admin_h,
        json={"to_status": "approved", "notes": "Approved via admin lifecycle"},
    )
    assert lc.status_code == 200, f"Admin lifecycle failed: {lc.text}"
    assert lc.json()["status"] == "approved"

    # Revert delivery: PATCH delivery with is_delivered=False
    rev = client.patch(
        f"/v1/businesses/{bid}/trade-purchases/{p1}/delivery",
        headers=admin_h,
        json={"is_delivered": False},
    )
    assert rev.status_code == 200, f"Admin revert delivery failed: {rev.text}"

    # Admin delete purchase
    del_resp = client.delete(
        f"/v1/businesses/{bid}/trade-purchases/{p1}",
        headers=admin_h,
    )
    assert del_resp.status_code == 204, f"Admin delete purchase failed: {del_resp.text}"

    # Verify manager without delete_access is refused on delete
    _, mgr_h = _create_member(owner_h, bid, "manager")
    p2 = _create_purchase(owner_h, bid, item_id, sid)
    mgr_del = client.delete(
        f"/v1/businesses/{bid}/trade-purchases/{p2}",
        headers=mgr_h,
    )
    assert mgr_del.status_code == 403, f"Manager without delete_access should get 403: {mgr_del.text}"
    assert "Permission denied: delete_access" in mgr_del.text


# --- U4 Regression Tests ---

def test_u4_admin_gets_200_like_manager_on_reports_and_active_sessions():
    owner_h, bid = _owner_and_business()
    _, admin_h = _create_member(owner_h, bid, "admin")
    _, mgr_h = _create_member(owner_h, bid, "manager")

    # trade-summary
    r_admin_sum = client.get(f"/v1/businesses/{bid}/reports/trade-summary", headers=admin_h, params=RANGE)
    r_mgr_sum = client.get(f"/v1/businesses/{bid}/reports/trade-summary", headers=mgr_h, params=RANGE)
    assert r_admin_sum.status_code == 200, f"Admin trade-summary failed: {r_admin_sum.text}"
    assert r_mgr_sum.status_code == 200, f"Manager trade-summary failed: {r_mgr_sum.text}"

    # trade-dashboard-snapshot
    r_admin_snap = client.get(f"/v1/businesses/{bid}/reports/trade-dashboard-snapshot", headers=admin_h, params=RANGE)
    r_mgr_snap = client.get(f"/v1/businesses/{bid}/reports/trade-dashboard-snapshot", headers=mgr_h, params=RANGE)
    assert r_admin_snap.status_code == 200, f"Admin snapshot failed: {r_admin_snap.text}"
    assert r_mgr_snap.status_code == 200, f"Manager snapshot failed: {r_mgr_snap.text}"

    # active-sessions
    r_admin_sess = client.get(f"/v1/businesses/{bid}/users/active-sessions", headers=admin_h)
    r_mgr_sess = client.get(f"/v1/businesses/{bid}/users/active-sessions", headers=mgr_h)
    assert r_admin_sess.status_code == 200, f"Admin active-sessions failed: {r_admin_sess.text}"
    assert r_mgr_sess.status_code == 200, f"Manager active-sessions failed: {r_mgr_sess.text}"


# --- U6 Regression Tests ---

def test_u6_staff_cannot_edit_purchase_by_default():
    from app.services.permissions import ROLE_DEFAULTS

    assert ROLE_DEFAULTS["staff"]["purchase_edit"] is False

    owner_h, bid = _owner_and_business()
    item_id, sid = _catalog_item_id(owner_h, bid)
    p_id = _create_purchase(owner_h, bid, item_id, sid)
    staff_h = _staff_headers(owner_h, bid)

    # Attempt to edit purchase
    edit_resp = client.put(
        f"/v1/businesses/{bid}/trade-purchases/{p_id}",
        headers=staff_h,
        json={
            "supplier_id": str(sid),
            "purchase_date": "2026-05-16",
            "lines": [
                {
                    "catalog_item_id": str(item_id),
                    "item_name": "RICE 25KG",
                    "qty": "25",
                    "unit": "bag",
                    "landing_cost": "1500",
                    "selling_cost": "1800",
                }
            ],
        },
    )
    assert edit_resp.status_code == 403, f"Staff purchase_edit must 403: {edit_resp.text}"
    assert "Permission denied: purchase_edit" in edit_resp.text


# --- U7 Regression Tests ---

def test_u7_reports_access_enforcement():
    owner_h, bid = _owner_and_business()
    mgr_id, mgr_h = _create_member(owner_h, bid, "manager")

    # Manager initially has reports_access=True
    r1 = client.get(f"/v1/businesses/{bid}/reports/trade-summary", headers=mgr_h, params=RANGE)
    assert r1.status_code == 200, r1.text

    # Revoke reports_access
    patch = client.patch(
        f"/v1/businesses/{bid}/users/{mgr_id}/permissions",
        headers=owner_h,
        json={"permissions": {"reports_access": False}},
    )
    assert patch.status_code == 200, patch.text

    # Manager now gets 403
    r2 = client.get(f"/v1/businesses/{bid}/reports/trade-summary", headers=mgr_h, params=RANGE)
    assert r2.status_code == 403, r2.text
    assert "Permission denied: reports_access" in r2.text

    # Saved report views also blocked
    rv = client.get(f"/v1/businesses/{bid}/report-views", headers=mgr_h)
    assert rv.status_code == 403, rv.text
    assert "Permission denied: reports_access" in rv.text


def test_u7_analytics_access_enforcement():
    owner_h, bid = _owner_and_business()
    _, sid = _catalog_item_id(owner_h, bid)
    mgr_id, mgr_h = _create_member(owner_h, bid, "manager")

    # Manager initially has analytics_access=True
    m1 = client.get(f"/v1/businesses/{bid}/suppliers/{sid}/metrics", headers=mgr_h, params=RANGE)
    assert m1.status_code == 200, m1.text

    # Revoke analytics_access
    patch = client.patch(
        f"/v1/businesses/{bid}/users/{mgr_id}/permissions",
        headers=owner_h,
        json={"permissions": {"analytics_access": False}},
    )
    assert patch.status_code == 200, patch.text

    # Manager now gets 403
    m2 = client.get(f"/v1/businesses/{bid}/suppliers/{sid}/metrics", headers=mgr_h, params=RANGE)
    assert m2.status_code == 403, m2.text
    assert "Permission denied: analytics_access" in m2.text


def test_u7_user_manage_enforcement():
    owner_h, bid = _owner_and_business()
    admin_id, admin_h = _create_member(owner_h, bid, "admin")

    # Admin initially has user_manage=True
    cr1 = client.post(
        f"/v1/businesses/{bid}/users",
        headers=admin_h,
        json={"full_name": "U1", "phone": "9812345678", "role": "staff", "password": "pass123456"},
    )
    assert cr1.status_code == 201, cr1.text

    # Revoke user_manage from admin
    patch = client.patch(
        f"/v1/businesses/{bid}/users/{admin_id}/permissions",
        headers=owner_h,
        json={"permissions": {"user_manage": False}},
    )
    assert patch.status_code == 200, patch.text

    # Admin now gets 403 when trying to create users
    cr2 = client.post(
        f"/v1/businesses/{bid}/users",
        headers=admin_h,
        json={"full_name": "U2", "phone": "9812345679", "role": "staff", "password": "pass123456"},
    )
    assert cr2.status_code == 403, cr2.text
    assert "Permission denied: user_manage" in cr2.text


def test_u7_delete_access_enforcement():
    owner_h, bid = _owner_and_business()
    item_id, sid = _catalog_item_id(owner_h, bid)
    p_id = _create_purchase(owner_h, bid, item_id, sid)
    admin_id, admin_h = _create_member(owner_h, bid, "admin")

    # Revoke delete_access from admin
    patch = client.patch(
        f"/v1/businesses/{bid}/users/{admin_id}/permissions",
        headers=owner_h,
        json={"permissions": {"delete_access": False}},
    )
    assert patch.status_code == 200, patch.text

    # Admin now gets 403 when trying to delete purchases
    d1 = client.delete(f"/v1/businesses/{bid}/trade-purchases/{p_id}", headers=admin_h)
    assert d1.status_code == 403, d1.text
    assert "Permission denied: delete_access" in d1.text


# --- U9 Regression Tests ---

def test_u9_dead_routes_confirmed_absent():
    dead_paths = [
        "/v1/admin/health",
        "/v1/admin/businesses-overview",
        "/v1/businesses/{business_id}/price-intelligence",
        "/v1/businesses/{business_id}/analytics/insights/trade",
        "/v1/businesses/{business_id}/analytics/goals",
        "/v1/businesses/{business_id}/analytics/items",
        "/v1/businesses/{business_id}/analytics/categories",
        "/v1/businesses/{business_id}/analytics/suppliers",
        "/v1/businesses/{business_id}/analytics/brokers",
    ]
    registered_paths = set(app.openapi().get("paths", {}).keys())
    for dead in dead_paths:
        assert dead not in registered_paths, f"Dead route should not be registered: {dead}"


# --- U12 Regression Tests ---

def test_u12_staff_blocked_from_contacts_and_catalog_writes():
    owner_h, bid = _owner_and_business()
    staff_h = _staff_headers(owner_h, bid)
    _, admin_h = _create_member(owner_h, bid, "admin")

    # 1. Supplier creation & update
    sup_post = client.post(
        f"/v1/businesses/{bid}/suppliers",
        headers=staff_h,
        json={"name": "Staff Supplier"},
    )
    assert sup_post.status_code == 403, f"Staff supplier create must 403: {sup_post.text}"

    # Admin creates supplier -> 201
    admin_sup = client.post(
        f"/v1/businesses/{bid}/suppliers",
        headers=admin_h,
        json={"name": "Admin Supplier"},
    )
    assert admin_sup.status_code == 201, admin_sup.text
    sup_id = admin_sup.json()["id"]

    # Staff updates supplier -> 403
    sup_patch = client.patch(
        f"/v1/businesses/{bid}/suppliers/{sup_id}",
        headers=staff_h,
        json={"name": "Updated By Staff"},
    )
    assert sup_patch.status_code == 403, f"Staff supplier patch must 403: {sup_patch.text}"

    # 2. Broker creation & update
    brk_post = client.post(
        f"/v1/businesses/{bid}/brokers",
        headers=staff_h,
        json={"name": "Staff Broker"},
    )
    assert brk_post.status_code == 403, f"Staff broker create must 403: {brk_post.text}"

    # 3. Category creation & update
    cat_post = client.post(
        f"/v1/businesses/{bid}/item-categories",
        headers=staff_h,
        json={"name": "Staff Category"},
    )
    assert cat_post.status_code == 403, f"Staff category create must 403: {cat_post.text}"

    # Admin creates category -> 201
    admin_cat = client.post(
        f"/v1/businesses/{bid}/item-categories",
        headers=admin_h,
        json={"name": "Admin Category"},
    )
    assert admin_cat.status_code == 201, admin_cat.text
    cat_id = admin_cat.json()["id"]

    # 4. Catalog item creation & update
    item_post = client.post(
        f"/v1/businesses/{bid}/catalog-items",
        headers=staff_h,
        json={
            "name": "Staff Item",
            "category_id": cat_id,
            "default_unit": "kg",
        },
    )
    # Owner decision (2026-12-19): staff may create and edit items; categories stay owner/admin/manager.
    assert item_post.status_code == 201, f"Staff catalog item create must work: {item_post.text}"

    # Admin creates catalog item -> 201
    admin_item = client.post(
        f"/v1/businesses/{bid}/catalog-items",
        headers=admin_h,
        json={
            "name": "Admin Item",
            "category_id": cat_id,
            "default_unit": "kg",
        },
    )
    assert admin_item.status_code == 201, admin_item.text
    item_id = admin_item.json()["id"]

    item_patch = client.patch(
        f"/v1/businesses/{bid}/catalog-items/{item_id}",
        headers=staff_h,
        json={"name": "Staff Renamed Item"},
    )
    assert item_patch.status_code == 200, f"Staff catalog item patch must work: {item_patch.text}"


def test_d8_password_not_echoed_in_422_validation_error():
    """Security D8: 422 RequestValidationError on password fields must not echo raw password."""
    # 1. Short password submitted directly on user registration / creation
    secret_pass = "pwd_short_123"[:5]  # "pwd_s", < 8 chars
    resp = client.post(
        "/v1/auth/register",
        json={
            "email": f"sec_d8_{uuid.uuid4().hex[:6]}@example.com",
            "password": secret_pass,
            "business_name": "Security Test Corp",
        },
    )
    assert resp.status_code == 422, resp.text
    # Sensitive password must not be present anywhere in the raw response text
    assert secret_pass not in resp.text, f"Raw secret was echoed in 422 response body: {resp.text}"

    data = resp.json()
    assert "detail" in data
    # Ensure any error mentioning password does not have the raw password in 'input'
    for err in data["detail"]:
        loc = [str(x).lower() for x in err.get("loc", ())]
        if any("password" in part for part in loc):
            assert "input" not in err or err.get("input") != secret_pass

    # 2. Missing field payload with sensitive password field present
    secret_pass2 = "super_secret_payload_pw_987"
    resp2 = client.post(
        "/v1/auth/register",
        json={
            "password": secret_pass2,
            "business_name": "Missing Required Fields Corp",
        },
    )
    assert resp2.status_code == 422, resp2.text
    assert secret_pass2 not in resp2.text, f"Raw secret leaked in missing field input: {resp2.text}"

