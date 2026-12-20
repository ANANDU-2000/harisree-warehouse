"""sales, sale_lines, sale_payments, customers: bills to customers.

Additive and idempotent (new tables only; no existing table is changed).
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "076_sales"
down_revision: Union[str, None] = "075_push_subscriptions"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _uuid(name: str, **kw):
    return sa.Column(name, sa.Uuid(as_uuid=True), **kw)


def upgrade() -> None:
    have = set(sa.inspect(op.get_bind()).get_table_names())
    if "customers" not in have:
        op.create_table(
            "customers",
            _uuid("id", primary_key=True),
            _uuid("business_id", nullable=False),
            sa.Column("name", sa.String(200), nullable=False),
            sa.Column("phone", sa.String(32)),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["business_id"], ["businesses.id"], ondelete="CASCADE"),
        )
        op.create_index("ix_customers_business_id", "customers", ["business_id"])
    if "sales" not in have:
        op.create_table(
            "sales",
            _uuid("id", primary_key=True),
            _uuid("business_id", nullable=False),
            sa.Column("bill_number", sa.String(32), nullable=False),
            sa.Column("sale_date", sa.Date(), nullable=False),
            _uuid("customer_id"),
            sa.Column("customer_name", sa.String(200)),
            sa.Column("subtotal", sa.Numeric(14, 2), nullable=False),
            sa.Column("discount", sa.Numeric(14, 2), nullable=False),
            sa.Column("tax_total", sa.Numeric(14, 2), nullable=False),
            sa.Column("total", sa.Numeric(14, 2), nullable=False),
            sa.Column("paid_amount", sa.Numeric(14, 2), nullable=False),
            sa.Column("payment_mode", sa.String(24)),
            sa.Column("status", sa.String(16), nullable=False),
            sa.Column("notes", sa.Text()),
            sa.Column("idempotency_key", sa.String(120)),
            _uuid("created_by"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("voided_at", sa.DateTime(timezone=True)),
            _uuid("voided_by"),
            sa.Column("void_reason", sa.String(255)),
            sa.ForeignKeyConstraint(["business_id"], ["businesses.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["customer_id"], ["customers.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["voided_by"], ["users.id"], ondelete="SET NULL"),
            sa.UniqueConstraint("business_id", "bill_number", name="uq_sales_business_bill_number"),
            sa.UniqueConstraint("business_id", "idempotency_key", name="uq_sales_business_idem"),
        )
        op.create_index("ix_sales_business_id", "sales", ["business_id"])
        op.create_index("ix_sales_status", "sales", ["status"])
        op.create_index("ix_sales_business_date", "sales", ["business_id", "sale_date"])
    if "sale_lines" not in have:
        op.create_table(
            "sale_lines",
            _uuid("id", primary_key=True),
            _uuid("sale_id", nullable=False),
            sa.Column("position", sa.Integer(), nullable=False),
            _uuid("item_id"),
            sa.Column("item_name", sa.String(300), nullable=False),
            sa.Column("unit", sa.String(32)),
            sa.Column("qty", sa.Numeric(12, 3), nullable=False),
            sa.Column("rate", sa.Numeric(12, 2), nullable=False),
            sa.Column("tax_percent", sa.Numeric(5, 2), nullable=False),
            sa.Column("line_total", sa.Numeric(14, 2), nullable=False),
            sa.Column("cost_per_unit", sa.Numeric(12, 2)),
            sa.ForeignKeyConstraint(["sale_id"], ["sales.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["item_id"], ["catalog_items.id"], ondelete="SET NULL"),
        )
        op.create_index("ix_sale_lines_sale_id", "sale_lines", ["sale_id"])
        op.create_index("ix_sale_lines_item_id", "sale_lines", ["item_id"])
    if "sale_payments" not in have:
        op.create_table(
            "sale_payments",
            _uuid("id", primary_key=True),
            _uuid("sale_id", nullable=False),
            sa.Column("amount", sa.Numeric(14, 2), nullable=False),
            sa.Column("mode", sa.String(24)),
            sa.Column("paid_at", sa.DateTime(timezone=True), nullable=False),
            _uuid("created_by"),
            sa.ForeignKeyConstraint(["sale_id"], ["sales.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        )
        op.create_index("ix_sale_payments_sale_id", "sale_payments", ["sale_id"])


def downgrade() -> None:
    for t in ("sale_payments", "sale_lines", "sales", "customers"):
        op.drop_table(t)
