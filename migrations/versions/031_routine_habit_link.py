"""Add optional explicit habit reference to a routine completion."""
from alembic import op
import sqlalchemy as sa

revision = "031_routine_habit_link"
down_revision = "030_routine_completion"


def upgrade() -> None:
    op.add_column(
        "routine_completion",
        sa.Column("habit_id", sa.Text, sa.ForeignKey("habit.id"), nullable=True),
        inline_references=True,
    )
    op.create_index("routine_completion_one_habit_per_day", "routine_completion", ["habit_id", "day"],
                    unique=True, sqlite_where=sa.column("habit_id").is_not(None))


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
