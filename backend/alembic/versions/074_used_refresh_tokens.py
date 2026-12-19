"""used_refresh_tokens: single-use refresh tokens (reuse detection).

Additive and idempotent (new table only).
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "074_used_refresh_tokens"
down_revision: Union[str, None] = "073_agent_pending_actions"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if "used_refresh_tokens" in sa.inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        "used_refresh_tokens",
        sa.Column("jti", sa.String(64), primary_key=True),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_used_refresh_tokens_user_id", "used_refresh_tokens", ["user_id"])
    op.create_index("ix_used_refresh_tokens_used_at", "used_refresh_tokens", ["used_at"])


def downgrade() -> None:
    op.drop_index("ix_used_refresh_tokens_used_at", table_name="used_refresh_tokens")
    op.drop_index("ix_used_refresh_tokens_user_id", table_name="used_refresh_tokens")
    op.drop_table("used_refresh_tokens")
