"""Add optional exercise routines and explicitly ordered planned items."""
from alembic import op
import sqlalchemy as sa

revision = "029_routine_catalog"
down_revision = "028_exercise_catalog"


def upgrade() -> None:
    op.create_table(
        "routine",
        sa.Column("id", sa.Text, primary_key=True, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("created_at", sa.BigInteger, nullable=False),
        sa.Column("revision", sa.BigInteger, nullable=False),
        sa.CheckConstraint("length(trim(name)) BETWEEN 1 AND 120", name="routine_name_length"),
        sa.CheckConstraint("revision >= 1", name="routine_revision_positive"),
    )
    op.create_table(
        "routine_item",
        sa.Column("routine_id", sa.Text, sa.ForeignKey("routine.id"), primary_key=True, nullable=False),
        sa.Column("position", sa.Integer, primary_key=True, nullable=False),
        sa.Column("exercise_id", sa.Text, sa.ForeignKey("exercise.id"), nullable=False),
        sa.Column("planned_count", sa.Integer, nullable=True),
        sa.CheckConstraint("position BETWEEN 0 AND 99", name="routine_item_position"),
        sa.CheckConstraint("planned_count BETWEEN 1 AND 1000000", name="routine_item_plan"),
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
