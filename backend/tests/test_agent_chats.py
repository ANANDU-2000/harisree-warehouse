import uuid

from fastapi.testclient import TestClient

from app.main import app
from tests.test_staff_financial_redaction import _owner_and_business, _staff_headers

client = TestClient(app)

MSGS = [
    {"id": 1, "role": "user", "text": "how much sugar"},
    {"id": 2, "role": "bot", "text": "You have 5 bags.", "audio": "AAAA"},
    {"id": 3, "role": "data", "tool": "stock_of", "data": {"items": []}},
]


def _base(bid):
    return f"/v1/businesses/{bid}/agent/chats"


def test_save_list_open_update_delete():
    h, bid = _owner_and_business()
    cid = str(uuid.uuid4())
    r = client.put(f"{_base(bid)}/{cid}", headers=h, json={"title": "how much sugar", "messages": MSGS})
    assert r.status_code == 200, r.text
    lst = client.get(_base(bid), headers=h).json()
    assert [c["id"] for c in lst] == [cid] and lst[0]["count"] == 3 and lst[0]["title"] == "how much sugar"
    got = client.get(f"{_base(bid)}/{cid}", headers=h).json()
    assert got["messages"][1] == {"id": 2, "role": "bot", "text": "You have 5 bags."}  # audio is never stored
    r = client.put(f"{_base(bid)}/{cid}", headers=h, json={"title": "renamed", "messages": MSGS[:1]})
    assert r.status_code == 200
    assert client.get(f"{_base(bid)}/{cid}", headers=h).json()["messages"] == MSGS[:1]
    assert len(client.get(_base(bid), headers=h).json()) == 1  # replaced, not duplicated
    assert client.delete(f"{_base(bid)}/{cid}", headers=h).status_code == 204
    assert client.get(f"{_base(bid)}/{cid}", headers=h).status_code == 404


def test_pending_cards_and_confirm_tokens_are_refused():
    h, bid = _owner_and_business()
    cid = str(uuid.uuid4())
    for bad in ({"id": 1, "role": "confirm", "summary": "x", "token": "t"}, {"id": 1, "role": "card", "card": {}}):
        r = client.put(f"{_base(bid)}/{cid}", headers=h, json={"title": "x", "messages": [bad]})
        assert r.status_code == 422, r.text
    assert client.get(f"{_base(bid)}/{cid}", headers=h).status_code == 404


def test_chats_are_private_to_their_user():
    owner_h, bid = _owner_and_business()
    staff_h = _staff_headers(owner_h, bid)
    cid = str(uuid.uuid4())
    assert client.put(f"{_base(bid)}/{cid}", headers=owner_h, json={"title": "secret", "messages": MSGS}).status_code == 200
    assert client.get(_base(bid), headers=staff_h).json() == []
    assert client.get(f"{_base(bid)}/{cid}", headers=staff_h).status_code == 404
    assert client.put(f"{_base(bid)}/{cid}", headers=staff_h, json={"title": "hijack", "messages": MSGS[:1]}).status_code == 404
    client.delete(f"{_base(bid)}/{cid}", headers=staff_h)  # no effect on someone else's chat
    assert client.get(f"{_base(bid)}/{cid}", headers=owner_h).json()["title"] == "secret"


def test_requires_login_and_other_business_is_closed():
    h, bid = _owner_and_business()
    assert client.get(_base(bid)).status_code in (401, 403)
    assert client.get(_base(uuid.uuid4()), headers=h).status_code in (403, 404)
