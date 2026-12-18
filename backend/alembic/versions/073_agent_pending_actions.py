"""agent_pending_actions: confirm-before-write tokens for the agent/MCP tool registry.

Additive and idempotent (new table only).
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "073_agent_pending_actions"
down_revision: Union[str, None] = "072_catalog_item_updated_at"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if "agent_pending_actions" in sa.inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        "agent_pending_actions",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("business_id", sa.Uuid(as_uuid=True), sa.ForeignKey("businesses.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("tool", sa.String(64), nullable=False),
        sa.Column("args_json", sa.JSON(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_agent_pending_actions_token_hash", "agent_pending_actions", ["token_hash"], unique=True)
    op.create_index("ix_agent_pending_actions_business_id", "agent_pending_actions", ["business_id"])
    op.create_index("ix_agent_pending_actions_expires_at", "agent_pending_actions", ["expires_at"])


def downgrade() -> None:
    op.drop_table("agent_pending_actions")
