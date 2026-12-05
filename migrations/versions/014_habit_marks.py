"""Add day-level completion marks for check habits."""

from alembic import op
import sqlalchemy as sa

revision = "014_habit_marks"
down_revision = "013_habits"


def upgrade() -> None:
    op.create_table(
        "habit_mark",
        sa.Column("id", sa.Text, primary_key=True),
        sa.Column("habit_id", sa.Text, sa.ForeignKey("habit.id"), nullable=False),
        sa.Column("day", sa.Text, nullable=False),
        sa.Column("status", sa.Text, nullable=False),
        sa.Column("revision", sa.BigInteger, nullable=False),
        sa.Column("updated_at", sa.BigInteger, nullable=False),
        sa.CheckConstraint("status IN ('done', 'not_done')", name="ck_habit_mark_status"),
        sa.CheckConstraint("revision >= 1", name="ck_habit_mark_revision"),
        sa.UniqueConstraint("day", "habit_id", name="uq_habit_mark_day_habit"),
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
