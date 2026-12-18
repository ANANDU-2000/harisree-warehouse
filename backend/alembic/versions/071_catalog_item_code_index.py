"""Index catalog_items (business_id, item_code) for barcode/item-code lookup.

Additive and idempotent.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "071_catalog_item_code_index"
down_revision: Union[str, None] = "070_ai_whatsapp_ops"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_IDX = "ix_catalog_items_business_item_code"


def _has_index() -> bool:
    insp = sa.inspect(op.get_bind())
    if "catalog_items" not in insp.get_table_names():
        return True  # nothing to index
    return any(i["name"] == _IDX for i in insp.get_indexes("catalog_items"))


def upgrade() -> None:
    if not _has_index():
        op.create_index(_IDX, "catalog_items", ["business_id", "item_code"])


def downgrade() -> None:
    if _has_index():
        op.drop_index(_IDX, table_name="catalog_items")
