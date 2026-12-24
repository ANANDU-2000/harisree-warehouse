"""connected_ai and connected_ai_keys: AI tools (Claude, ChatGPT) the owner allowed, and their keys, stored hashed.
agent_pending_actions.source: which AI tool asked for a waiting change.

Additive and idempotent (two new tables, one new optional column; no existing data is changed).
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "079_connected_ai"
down_revision: Union[str, None] = "078_learning"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    have = insp.get_table_names()
    if "connected_ai" not in have:
        op.create_table(
            "connected_ai",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
            sa.Column("business_id", sa.Uuid(as_uuid=True), sa.ForeignKey("businesses.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("name", sa.String(80), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("used_on", sa.Date(), nullable=True),
            sa.Column("used_count", sa.Integer(), nullable=False, server_default="0"),
        )
        op.create_index("ix_connected_ai_business_id", "connected_ai", ["business_id"])
    if "connected_ai_keys" not in have:
        op.create_table(
            "connected_ai_keys",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
            sa.Column("connected_ai_id", sa.Uuid(as_uuid=True), sa.ForeignKey("connected_ai.id", ondelete="CASCADE"), nullable=False),
            sa.Column("kind", sa.String(16), nullable=False),
            sa.Column("key_hash", sa.String(64), nullable=False),
            sa.Column("data", sa.JSON().with_variant(JSONB, "postgresql"), nullable=False),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("key_hash", name="uq_connected_ai_key_hash"),
        )
        op.create_index("ix_connected_ai_keys_connected_ai_id", "connected_ai_keys", ["connected_ai_id"])
    if "source" not in {c["name"] for c in insp.get_columns("agent_pending_actions")}:
        op.add_column("agent_pending_actions", sa.Column("source", sa.String(80), nullable=True))


def downgrade() -> None:
    op.drop_column("agent_pending_actions", "source")
    op.drop_table("connected_ai_keys")
    op.drop_table("connected_ai")
