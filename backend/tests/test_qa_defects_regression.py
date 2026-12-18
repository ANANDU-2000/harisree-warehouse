"""Regression tests for QA-identified defects:
Defect 1: Weak, no-digit, or overlong passwords return 422 Unprocessable Entity
         for user create and auth reset-password routes instead of 500.
Defect 2: Staff users with analytics_access permission flag still receive 403 Forbidden
         on supplier and broker metrics routes.
"""

import uuid
from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)
RANGE = {"from": "2026-05-01", "to": "2026-05-31"}


def _owner_and_business():
    u = uuid.uuid4().hex[:10]
    email = f"own{u}@test.hexa.local"
    r = client.post(
        "/v1/auth/register",
        json={"username": f"ow{u}", "email": email, "password": "testpass12"},
    )
    assert r.status_code == 200, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    bid = client.get("/v1/me/businesses", headers=h).json()[0]["id"]
    return h, bid


def _create_contacts(owner_h, bid):
    suffix = uuid.uuid4().hex[:6]
    s_res = client.post(
        f"/v1/businesses/{bid}/suppliers",
        headers=owner_h,
        json={"name": f"Supplier {suffix}", "phone": "9876543210"},
    )
    assert s_res.status_code == 201, s_res.text
    sid = s_res.json()["id"]

    b_res = client.post(
        f"/v1/businesses/{bid}/brokers",
        headers=owner_h,
        json={"name": f"Broker {suffix}", "phone": "9876543211"},
    )
    assert b_res.status_code == 201, b_res.text
    brid = b_res.json()["id"]
    return sid, brid


def test_user_create_rejects_weak_and_long_passwords():
    owner_h, bid = _owner_and_business()

    # Passwords with no digits or overlong must return 422, not 500
    invalid_passwords = [
        "abcdefgh",
        "ABCDEFGHIJ",
        "!!!!!!!!!!",
        "x" * 5000,
        "x" * 129,
        "password123",  # common password in blocklist
    ]

    for pwd in invalid_passwords:
        phone = f"91{uuid.uuid4().int % 100000000:08d}"
        res = client.post(
            f"/v1/businesses/{bid}/users",
            headers=owner_h,
            json={
                "full_name": "Test User",
                "phone": phone,
                "role": "staff",
                "password": pwd,
            },
        )
        assert res.status_code == 422, f"Expected 422 for password {pwd[:20]!r}, got {res.status_code}: {res.text}"

    # Also test admin with no-digit password
    phone_admin = f"91{uuid.uuid4().int % 100000000:08d}"
    res_admin = client.post(
        f"/v1/businesses/{bid}/users",
        headers=owner_h,
        json={
            "full_name": "Admin User",
            "phone": phone_admin,
            "role": "admin",
            "password": "abcdefgh",
        },
    )
    assert res_admin.status_code == 422, f"Expected 422 for admin password with no digits, got {res_admin.status_code}"

    # Valid staff password succeeds (201)
    phone_valid = f"91{uuid.uuid4().int % 100000000:08d}"
    res_valid = client.post(
        f"/v1/businesses/{bid}/users",
        headers=owner_h,
        json={
            "full_name": "Valid Staff",
            "phone": phone_valid,
            "role": "staff",
            "password": "staffpass12",
        },
    )
    assert res_valid.status_code == 201, res_valid.text


def test_reset_password_rejects_weak_and_long_passwords():
    # POST /v1/auth/reset-password must reject weak, no-digit, or overlong password with 422
    invalid_passwords = [
        "abcdefgh",
        "ABCDEFGHIJ",
        "!!!!!!!!!!",
        "x" * 5000,
        "x" * 129,
        "password123",
        "short1",
    ]

    for pwd in invalid_passwords:
        res = client.post(
            "/v1/auth/reset-password",
            json={
                "token": "validlookingtoken12345",
                "new_password": pwd,
            },
        )
        assert res.status_code == 422, f"Expected 422 for reset-password {pwd[:20]!r}, got {res.status_code}: {res.text}"


def test_staff_with_analytics_flag_gets_403_on_both_metrics_routes():
    owner_h, bid = _owner_and_business()
    sid, brid = _create_contacts(owner_h, bid)

    # Create staff user
    phone = f"93{uuid.uuid4().int % 100000000:08d}"
    staff_email = f"staff_{uuid.uuid4().hex[:6]}@test.hexa.local"
    cr = client.post(
        f"/v1/businesses/{bid}/users",
        headers=owner_h,
        json={
            "full_name": "Staff Worker",
            "phone": phone,
            "email": staff_email,
            "role": "staff",
            "password": "staffpass12",
        },
    )
    assert cr.status_code == 201, cr.text
    staff_id = cr.json()["user"]["id"]

    # Staff user login
    login_res = client.post(
        "/v1/auth/login",
        json={"email": staff_email, "password": "staffpass12"},
    )
    assert login_res.status_code == 200, login_res.text
    staff_h = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

    # By default, staff without flag gets 403
    m_sup_default = client.get(
        f"/v1/businesses/{bid}/suppliers/{sid}/metrics", headers=staff_h, params=RANGE
    )
    assert m_sup_default.status_code == 403

    # Owner patches staff user permissions to grant analytics_access: true
    patch_res = client.patch(
        f"/v1/businesses/{bid}/users/{staff_id}/permissions",
        headers=owner_h,
        json={"permissions": {"analytics_access": True}},
    )
    assert patch_res.status_code == 200, patch_res.text
    assert patch_res.json()["permissions"]["analytics_access"] is True

    # Even with analytics_access: true, staff role MUST be blocked with 403 on supplier metrics
    m_sup = client.get(
        f"/v1/businesses/{bid}/suppliers/{sid}/metrics", headers=staff_h, params=RANGE
    )
    assert m_sup.status_code == 403, f"Expected 403 for staff on supplier metrics, got {m_sup.status_code}: {m_sup.text}"
    assert "Access denied. Required roles" in m_sup.text

    # And staff role MUST be blocked with 403 on broker metrics
    m_brk = client.get(
        f"/v1/businesses/{bid}/brokers/{brid}/metrics", headers=staff_h, params=RANGE
    )
    assert m_brk.status_code == 403, f"Expected 403 for staff on broker metrics, got {m_brk.status_code}: {m_brk.text}"
    assert "Access denied. Required roles" in m_brk.text

    # Owner gets 200 on both
    o_sup = client.get(
        f"/v1/businesses/{bid}/suppliers/{sid}/metrics", headers=owner_h, params=RANGE
    )
    assert o_sup.status_code == 200, o_sup.text

    o_brk = client.get(
        f"/v1/businesses/{bid}/brokers/{brid}/metrics", headers=owner_h, params=RANGE
    )
    assert o_brk.status_code == 200, o_brk.text
