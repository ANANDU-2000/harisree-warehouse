"""catalog_items.updated_at (+ index) for the barcode index delta feed.

Additive and idempotent. Existing rows keep NULL; readers use
COALESCE(deleted_at, updated_at, created_at).
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "072_catalog_item_updated_at"
down_revision: Union[str, None] = "071_catalog_item_code_index"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_IDX = "ix_catalog_items_updated_at"


def _insp():
    return sa.inspect(op.get_bind())


def upgrade() -> None:
    insp = _insp()
    if "catalog_items" not in insp.get_table_names():
        return
    cols = {c["name"] for c in insp.get_columns("catalog_items")}
    if "updated_at" not in cols:
        op.add_column(
            "catalog_items",
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        )
    if not any(i["name"] == _IDX for i in _insp().get_indexes("catalog_items")):
        op.create_index(_IDX, "catalog_items", ["updated_at"])


def downgrade() -> None:
    insp = _insp()
    if "catalog_items" not in insp.get_table_names():
        return
    if any(i["name"] == _IDX for i in insp.get_indexes("catalog_items")):
        op.drop_index(_IDX, table_name="catalog_items")
    if "updated_at" in {c["name"] for c in insp.get_columns("catalog_items")}:
        op.drop_column("catalog_items", "updated_at")
