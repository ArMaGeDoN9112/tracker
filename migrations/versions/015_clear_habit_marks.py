"""Keep a revision for cleared daily habit marks."""

from alembic import op
import sqlalchemy as sa

revision = "015_clear_habit_marks"
down_revision = "014_habit_marks"


def upgrade() -> None:
    op.add_column("habit_mark", sa.Column("cleared", sa.Boolean, nullable=False, server_default=sa.false()))


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
