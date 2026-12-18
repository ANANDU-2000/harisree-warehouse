import asyncio
import uuid
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy import update

from app.database import async_session_factory
from app.main import app
from app.models import CatalogItem, TradePurchase
from app.services.stock_data_audit import (
    proposed_repair_sql,
    purchases_confirmed_not_committed,
    stock_rows_not_matching_movements,
)
from tests.test_trade_purchases import _catalog_item_id, _line_body, _register_and_business, _supplier_id

client = TestClient(app)


def test_audit_finds_old_uncommitted_purchases_and_ledger_mismatch_without_writing():
    h, bid = _register_and_business()
    b = uuid.UUID(bid)
    sid, iid = _supplier_id(h, bid), _catalog_item_id(h, bid)
    from datetime import date

    p = client.post(
        f"/v1/businesses/{bid}/trade-purchases",
        headers=h,
        json={"purchase_date": date.today().isoformat(), "status": "confirmed", "supplier_id": sid, "lines": [_line_body(iid)]},
    ).json()
    client.post(f"/v1/businesses/{bid}/stock/{iid}/opening-stock", headers=h,
                json={"qty": 5, "reason": "Initial", "idempotency_key": "audit:" + uuid.uuid4().hex}).raise_for_status()

    async def run(mutate=False):
        async with async_session_factory() as db:
            if mutate:
                await db.execute(update(TradePurchase).where(TradePurchase.id == uuid.UUID(p["id"]))
                                 .values(created_at=datetime.now(timezone.utc) - timedelta(days=3)))
                await db.execute(update(CatalogItem).where(CatalogItem.id == uuid.UUID(iid)).values(current_stock=9))
                await db.commit()
            return (
                await purchases_confirmed_not_committed(db, b),
                await stock_rows_not_matching_movements(db, b),
            )

    stuck, mism = asyncio.run(run())
    assert stuck == [] and mism == []  # fresh purchase, ledger agrees with on-hand

    stuck, mism = asyncio.run(run(mutate=True))
    assert [s["purchase_id"] for s in stuck] == [p["id"]]
    assert len(mism) == 1 and mism[0]["difference"] == 4.0 and mism[0]["sum_of_movements"] == 5.0
    sql = proposed_repair_sql(mism)[0]
    assert sql.splitlines()[1].startswith("UPDATE catalog_items SET current_stock = 5.0")

    # read-only: running the audit again changes nothing
    again = asyncio.run(run())
    assert again[1] == mism
