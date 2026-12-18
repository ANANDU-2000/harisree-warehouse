"""Read-only stock data audit. Run from backend/:  python scripts/stock_data_audit.py [business_uuid]

Prints counts and the first rows of each finding plus proposed repair SQL for human review.
Never modifies data.
"""
import asyncio
import sys
import uuid

sys.path.insert(0, ".")

from app.database import async_session_factory  # noqa: E402
from app.services.stock_data_audit import (  # noqa: E402
    proposed_repair_sql,
    purchases_confirmed_not_committed,
    stock_rows_not_matching_movements,
)


async def main(business_id: uuid.UUID | None) -> None:
    async with async_session_factory() as db:
        stuck = await purchases_confirmed_not_committed(db, business_id)
        mism = await stock_rows_not_matching_movements(db, business_id)
    print(f"purchases confirmed but not stock_committed (>1 day): {len(stuck)}")
    for r in stuck[:20]:
        print("  ", r)
    print(f"items whose on-hand differs from the movement ledger: {len(mism)}")
    for r in mism[:20]:
        print("  ", r)
    for sql in proposed_repair_sql(mism)[:20]:
        print(sql)


if __name__ == "__main__":
    asyncio.run(main(uuid.UUID(sys.argv[1]) if len(sys.argv) > 1 else None))
