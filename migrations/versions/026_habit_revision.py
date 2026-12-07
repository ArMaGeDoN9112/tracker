"""Add revision checks for changes to a habit card."""
from alembic import op
import sqlalchemy as sa

revision = "026_habit_revision"
down_revision = "025_habit_lifecycle"


def upgrade() -> None:
    op.add_column(
        "habit",
        sa.Column("revision", sa.BigInteger, nullable=False, server_default="1"),
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
