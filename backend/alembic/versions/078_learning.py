"""learned_words and business_settings: words that find an item, and settings of one shop (AI limits).

Additive and idempotent (new tables only; no existing table is changed).
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "078_learning"
down_revision: Union[str, None] = "077_agent_chats"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    have = sa.inspect(op.get_bind()).get_table_names()
    if "learned_words" not in have:
        op.create_table(
            "learned_words",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
            sa.Column("business_id", sa.Uuid(as_uuid=True), sa.ForeignKey("businesses.id", ondelete="CASCADE"), nullable=False),
            sa.Column("word", sa.String(80), nullable=False),
            sa.Column("item_id", sa.Uuid(as_uuid=True), sa.ForeignKey("catalog_items.id", ondelete="CASCADE"), nullable=False),
            sa.Column("times", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("business_id", "word", "item_id", name="uq_learned_word"),
        )
    if "business_settings" not in have:
        op.create_table(
            "business_settings",
            sa.Column("business_id", sa.Uuid(as_uuid=True), sa.ForeignKey("businesses.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("key", sa.String(64), primary_key=True),
            sa.Column("value", sa.JSON().with_variant(JSONB, "postgresql"), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )


def downgrade() -> None:
    op.drop_table("business_settings")
    op.drop_table("learned_words")
