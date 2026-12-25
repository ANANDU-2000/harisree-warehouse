"""app_errors: faults of the app and the server, grouped, for the owner's App health page.
whatsapp_delivery_logs: message_id (to match Meta's delivery reports) and send_after (when a waiting order goes out).

Additive and idempotent (one new table, two new optional columns; no existing data is changed).
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "080_app_health"
down_revision: Union[str, None] = "079_connected_ai"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    if "app_errors" not in insp.get_table_names():
        op.create_table(
            "app_errors",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
            sa.Column("business_id", sa.Uuid(as_uuid=True), sa.ForeignKey("businesses.id", ondelete="CASCADE"), nullable=True),
            sa.Column("fingerprint", sa.String(64), nullable=False),
            sa.Column("kind", sa.String(16), nullable=False),
            sa.Column("message", sa.String(300), nullable=False),
            sa.Column("page", sa.String(200), nullable=True),
            sa.Column("detail", sa.Text(), nullable=True),
            sa.Column("version", sa.String(40), nullable=True),
            sa.Column("role", sa.String(16), nullable=True),
            sa.Column("times", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("first_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("last_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("fixed_at", sa.DateTime(timezone=True), nullable=True),
            sa.UniqueConstraint("fingerprint", name="uq_app_errors_fingerprint"),
        )
        op.create_index("ix_app_errors_last_at", "app_errors", ["last_at"])
    have = {c["name"] for c in insp.get_columns("whatsapp_delivery_logs")}
    if "message_id" not in have:
        op.add_column("whatsapp_delivery_logs", sa.Column("message_id", sa.String(128), nullable=True))
        op.create_index("ix_whatsapp_delivery_logs_message_id", "whatsapp_delivery_logs", ["message_id"])
    if "send_after" not in have:
        op.add_column("whatsapp_delivery_logs", sa.Column("send_after", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("whatsapp_delivery_logs", "send_after")
    op.drop_index("ix_whatsapp_delivery_logs_message_id", table_name="whatsapp_delivery_logs")
    op.drop_column("whatsapp_delivery_logs", "message_id")
    op.drop_table("app_errors")
