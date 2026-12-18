"""E5: JSON GETs under /v1 get an ETag and answer 304 to If-None-Match."""

from fastapi.testclient import TestClient

from app.main import app
from tests.test_staff_financial_redaction import _owner_and_business

client = TestClient(app)


def test_list_get_has_etag_and_304_on_repeat_and_changes_after_write():
    h, bid = _owner_and_business()
    url = f"/v1/businesses/{bid}/suppliers"
    first = client.get(url, headers=h)
    assert first.status_code == 200
    etag = first.headers["etag"]
    assert etag and first.headers.get("cache-control")

    again = client.get(url, headers={**h, "If-None-Match": etag})
    assert again.status_code == 304 and again.content == b""
    assert again.headers["etag"] == etag

    created = client.post(url, headers=h, json={"name": "Etag Sup", "phone": "9876501234"})
    assert created.status_code == 201
    changed = client.get(url, headers={**h, "If-None-Match": etag})
    assert changed.status_code == 200 and changed.headers["etag"] != etag
    assert any(s["name"] == "Etag Sup" for s in changed.json())


def test_etag_is_per_user_content_not_shared_and_posts_and_streams_untouched():
    h, bid = _owner_and_business()
    h2, bid2 = _owner_and_business()
    a = client.get(f"/v1/businesses/{bid}/suppliers", headers=h)
    # another business cannot reuse this validator to read its own data as 304
    assert client.get(f"/v1/businesses/{bid}/suppliers", headers={**h2, "If-None-Match": a.headers["etag"]}).status_code == 403
    p = client.post(f"/v1/businesses/{bid}/suppliers", headers=h, json={"name": "P", "phone": "9876501234"})
    assert p.status_code == 201 and "etag" not in p.headers
    chat = client.post(f"/v1/businesses/{bid}/agent/chat", headers=h, json={"message": "hi"})
    assert chat.status_code == 200 and "etag" not in chat.headers


def test_existing_etag_endpoints_are_not_double_wrapped():
    h, bid = _owner_and_business()
    r = client.get(f"/v1/businesses/{bid}/stock/list", headers=h)
    assert r.status_code == 200 and r.headers.get("etag")
