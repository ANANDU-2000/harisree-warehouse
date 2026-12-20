"""agent_chats: saved assistant conversations, private to the user who had them.

Additive and idempotent (new table only; no existing table is changed).
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "077_agent_chats"
down_revision: Union[str, None] = "076_sales"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if "agent_chats" in sa.inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        "agent_chats",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("business_id", sa.Uuid(as_uuid=True), sa.ForeignKey("businesses.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("messages", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_agent_chats_user_updated", "agent_chats", ["business_id", "user_id", "updated_at"])


def downgrade() -> None:
    op.drop_index("ix_agent_chats_user_updated", table_name="agent_chats")
    op.drop_table("agent_chats")
