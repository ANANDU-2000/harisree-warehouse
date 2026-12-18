"""E2b: a staff task can only be assigned to a member of THIS business."""

import uuid

from tests.test_staff_financial_redaction import _owner_and_business, _staff_headers, client


def _staff_user_id(owner_h, bid, staff_h):
    me = client.get("/v1/me/profile", headers=staff_h)
    assert me.status_code == 200, me.text
    return me.json()["id"]


def test_task_for_unknown_user_is_rejected():
    h, bid = _owner_and_business()
    r = client.post(
        f"/v1/businesses/{bid}/staff/tasks",
        headers=h,
        json={"staff_id": str(uuid.uuid4()), "task_type": "general"},
    )
    assert r.status_code in (404, 422), r.text


def test_task_for_member_of_another_business_is_rejected():
    h, bid = _owner_and_business()
    oh, obid = _owner_and_business()
    other_staff_h = _staff_headers(oh, obid)
    other_staff_id = _staff_user_id(oh, obid, other_staff_h)
    r = client.post(
        f"/v1/businesses/{bid}/staff/tasks",
        headers=h,
        json={"staff_id": other_staff_id, "task_type": "general"},
    )
    assert r.status_code in (404, 422), r.text


def test_task_for_own_staff_member_still_works():
    h, bid = _owner_and_business()
    staff_h = _staff_headers(h, bid)
    sid = _staff_user_id(h, bid, staff_h)
    r = client.post(
        f"/v1/businesses/{bid}/staff/tasks",
        headers=h,
        json={"staff_id": sid, "task_type": "general"},
    )
    assert r.status_code == 200, r.text
