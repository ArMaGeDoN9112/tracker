"""Allow soft deletion of quantity events."""

from alembic import op
import sqlalchemy as sa

revision = "018_delete_habit_qty"
down_revision = "017_habit_qty_revision"


def upgrade() -> None:
    op.add_column("habit_quantity", sa.Column("deleted_at", sa.BigInteger, nullable=True))


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
