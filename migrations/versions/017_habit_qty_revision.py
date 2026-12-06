"""Add revision checks for editing habit quantities."""

from alembic import op
import sqlalchemy as sa

revision = "017_habit_qty_revision"
down_revision = "016_habit_quantities"


def upgrade() -> None:
    op.add_column(
        "habit_quantity",
        sa.Column("revision", sa.BigInteger, nullable=False, server_default=sa.text("1")),
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
