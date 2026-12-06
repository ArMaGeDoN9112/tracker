"""Add quantity events for habits with a unit."""

from alembic import op
import sqlalchemy as sa

revision = "016_habit_quantities"
down_revision = "015_clear_habit_marks"


def upgrade() -> None:
    op.create_table(
        "habit_quantity",
        sa.Column("id", sa.Text, primary_key=True),
        sa.Column("habit_id", sa.Text, sa.ForeignKey("habit.id"), nullable=False),
        sa.Column("day", sa.Text, nullable=False),
        sa.Column("amount", sa.Integer, nullable=False),
        sa.Column("unit", sa.Text, nullable=False),
        sa.Column("created_at", sa.BigInteger, nullable=False),
        sa.CheckConstraint("typeof(amount) = 'integer' AND amount BETWEEN 1 AND 2147483647", name="ck_habit_quantity_amount"),
        sa.CheckConstraint("length(trim(unit)) BETWEEN 1 AND 40", name="ck_habit_quantity_unit"),
    )
    op.create_index("ix_habit_quantity_day", "habit_quantity", ["day", "created_at", "id"])


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
