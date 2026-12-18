"""E2c: two simultaneous 'create supplier' requests with the same name must yield exactly one record."""

import asyncio
import uuid

import httpx

from app.main import app
from tests.test_staff_financial_redaction import _owner_and_business


async def _race(h, bid, name):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        body = {"name": name, "phone": "9876501234"}
        rs = await asyncio.gather(
            *[c.post(f"/v1/businesses/{bid}/suppliers", headers=h, json=body) for _ in range(4)]
        )
        codes = sorted(r.status_code for r in rs)
        assert codes.count(201) == 1, codes
        assert all(code in (201, 409) for code in codes), codes
        lst = await c.get(f"/v1/businesses/{bid}/suppliers", headers=h)
        assert [s["name"] for s in lst.json()].count(name) == 1


async def _race_category(h, bid, name):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        rs = await asyncio.gather(
            *[c.post(f"/v1/businesses/{bid}/item-categories", headers=h, json={"name": name}) for _ in range(4)]
        )
        codes = sorted(r.status_code for r in rs)
        assert codes.count(201) == 1 and all(x in (201, 409) for x in codes), codes


async def _race_item_and_broker(h, bid):
    base = f"/v1/businesses/{bid}"
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        cid = (await c.post(f"{base}/item-categories", headers=h, json={"name": f"CI{uuid.uuid4().hex[:5]}"})).json()["id"]
        tid = (await c.get(f"{base}/item-categories/{cid}/category-types", headers=h)).json()[0]["id"]
        nm = f"RaceItem {uuid.uuid4().hex[:5]}"
        rs = await asyncio.gather(
            *[c.post(f"{base}/catalog-items", headers=h, json={"category_id": cid, "type_id": tid, "name": nm, "default_unit": "kg"}) for _ in range(4)]
        )
        codes = sorted(r.status_code for r in rs)
        assert codes.count(201) == 1 and all(x in (201, 409) for x in codes), ("item", codes)
        bn = f"RaceBroker {uuid.uuid4().hex[:5]}"
        rs = await asyncio.gather(*[c.post(f"{base}/brokers", headers=h, json={"name": bn}) for _ in range(4)])
        codes = sorted(r.status_code for r in rs)
        assert codes.count(201) == 1 and all(x in (201, 409) for x in codes), ("broker", codes)


async def _both(h, bid):
    await _race(h, bid, f"Race {uuid.uuid4().hex[:6]}")
    await _race_category(h, bid, f"RaceCat {uuid.uuid4().hex[:6]}")
    await _race_item_and_broker(h, bid)


def test_parallel_duplicate_supplier_and_category_create_one_each():
    # One event loop for both: the async DB engine is bound to the loop that first used it.
    h, bid = _owner_and_business()
    asyncio.run(_both(h, bid))
