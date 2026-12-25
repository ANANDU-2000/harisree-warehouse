"""App health: faults are kept without anything a person typed, and only the owner sees them."""
import asyncio
import json
import logging

import pytest

from app.database import async_session_factory
from app.services import app_health as H
from tests.connect_help import client
from tests.test_staff_financial_redaction import _owner_and_business, _staff_headers


@pytest.fixture(autouse=True)
def _clean(monkeypatch, tmp_path):
    from app.routers.app_health import _TOLD

    _TOLD.reset()
    H.catcher.waiting.clear()
    monkeypatch.setattr(H, "UPDATE_FILE", tmp_path / "update.json")


def run(work):
    async def go():
        async with async_session_factory() as db:
            return await work(db)

    return asyncio.run(go())


@pytest.mark.parametrize("said, kept", [
    ("Cannot read properties of undefined (reading 'name')", "Cannot read properties of undefined (reading 'name')"),
    ('Unexpected token \'S\', "SUGAR 50KG" is not valid JSON', "Unexpected token …, … is not valid JSON"),
    ("No supplier 'KALPAKA TRADERS' for ₹1,05,000", "No supplier … for #"),
    ("call 9876543210 or a@b.com at https://x.y/z?k=1", "call # or … at …"),
    ("പഞ്ചസാര missing", "… missing"),
    ('open "never closed SUGAR', "open …"),
])
def test_what_people_typed_is_taken_out(said, kept):
    assert H.plain(said) == kept


def test_page_and_places_hold_no_ids():
    assert H.page_of("/catalog/item/3fa85f64-5717-4562-b3fc-2c963f66afa6?q=sugar#x") == "/catalog/item/:id"
    assert H.page_of("/i/SUGAR50") == "/i/:id"
    assert H.places("Error: SUGAR\n at a (https://dc.x.ts.net/assets/index-Ab1_.js:12:345)\n at evil 9876543210") == "assets/index-Ab1_.js:12:345"


def test_the_app_tells_only_the_owner_sees_and_fixed_comes_back():
    h, bid = _owner_and_business()
    staff = _staff_headers(h, bid)
    url = f"/v1/businesses/{bid}/app-health"
    body = {"message": "x is not a function at \"SUGAR\"", "stack": "at (assets/a.js:1:2)", "page": "/purchase/new?x=1", "version": "abc1234"}
    for who in (h, staff, staff):
        assert client.post(url, headers=who, json=body).status_code == 204
    assert client.get(url, headers=staff).status_code == 403
    one, = client.get(url, headers=h).json()["errors"]
    assert (one["times"], one["message"], one["page"], one["detail"], one["fixed"]) == (3, "x is not a function at …", "/purchase/new", "assets/a.js:1:2", False)
    assert client.post(f"{url}/{one['id']}/fixed", headers=staff).status_code == 403
    assert client.post(f"{url}/{one['id']}/fixed", headers=h).status_code == 204
    assert client.get(url, headers=h).json()["errors"][0]["fixed"] is True
    client.post(url, headers=h, json=body)
    again = client.get(url, headers=h).json()["errors"][0]
    assert again["fixed"] is False and again["times"] == 4
    # another shop neither sees nor changes it
    h2, bid2 = _owner_and_business()
    assert client.get(f"/v1/businesses/{bid2}/app-health", headers=h2).json()["errors"] == []
    assert client.post(f"/v1/businesses/{bid2}/app-health/{one['id']}/fixed", headers=h2).status_code == 404
    assert client.post(url, headers=h2, json=body).status_code == 403
    assert client.post(url, json=body).status_code == 401


def test_a_page_failing_in_a_loop_does_not_fill_the_list():
    h, bid = _owner_and_business()
    for i in range(30):
        client.post(f"/v1/businesses/{bid}/app-health", headers=h, json={"message": f"fault {chr(97 + i % 26)}{chr(97 + i // 26)}"})
    assert len(client.get(f"/v1/businesses/{bid}/app-health", headers=h).json()["errors"]) == 20


def test_a_server_fault_is_kept_by_type_and_place_and_the_owner_is_told_once():
    h, bid = _owner_and_business()
    log = logging.getLogger("app.somewhere")
    log.addHandler(H.catcher)
    try:
        for _ in range(3):
            try:
                H.last_update.__wrapped__  # noqa: B018 - a real fault
            except AttributeError as e:
                log.exception("Unhandled | %s %s", "GET", f"/v1/businesses/{bid}/secret-9876543210")
                assert e
    finally:
        log.removeHandler(H.catcher)
    async def tick(db):
        return await H.warn_owner(db, await H.keep_faults(db))

    assert run(tick) >= 1
    got = [e for e in client.get(f"/v1/businesses/{bid}/app-health", headers=h).json()["errors"] if e["kind"] == "server" and "AttributeError" in e["message"]]
    assert got and got[0]["times"] == 3 and "9876543210" not in json.dumps(got) and got[0]["page"] == "/v1/businesses/:id/:id"
    assert run(tick) == 0
    note = [n for n in client.get(f"/v1/businesses/{bid}/notifications", headers=h).json() if n["kind"] == "app_problem"]
    assert len(note) == 1 and note[0]["action_route"] == "/settings/app-health"


def test_a_failed_update_is_shown_and_told_once():
    h, bid = _owner_and_business()
    H.UPDATE_FILE.write_bytes(b"\xef\xbb\xbf" + json.dumps({"ok": False, "version": "abc1234", "at": "2026-12-25T10:00:00+05:30", "step": "build"}).encode())
    assert client.get(f"/v1/businesses/{bid}/app-health", headers=h).json()["update"] == {"ok": False, "version": "abc1234", "at": "2026-12-25T10:00:00+05:30", "step": "build"}
    assert run(lambda db: H.warn_owner(db, 0)) >= 1
    assert run(lambda db: H.warn_owner(db, 0)) == 0
    H.UPDATE_FILE.write_text("not json")
    assert H.last_update() is None
