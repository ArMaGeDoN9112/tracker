"""Store dated habit lifecycle changes without changing existing marks."""
from alembic import op
import sqlalchemy as sa

revision = "025_habit_lifecycle"
down_revision = "024_book_revision"


def upgrade() -> None:
    op.create_table(
        "habit_transition",
        sa.Column("habit_id", sa.Text, sa.ForeignKey("habit.id"), primary_key=True),
        sa.Column("revision", sa.BigInteger, primary_key=True),
        sa.Column("effective_day", sa.Text, nullable=False),
        sa.Column("status", sa.Text, nullable=False),
        sa.Column("created_at", sa.BigInteger, nullable=False),
        sa.CheckConstraint("revision >= 1", name="ck_habit_transition_revision"),
        sa.CheckConstraint("status IN ('active', 'paused', 'archived')", name="ck_habit_transition_status"),
    )
    op.create_index("ix_habit_transition_day", "habit_transition", ["habit_id", "effective_day", "revision"])


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
