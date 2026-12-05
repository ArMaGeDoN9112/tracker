"""Add definitions for owner-configured habits."""
from alembic import op
import sqlalchemy as sa

revision = "013_habits"
down_revision = "012_meal_type"


def upgrade() -> None:
    op.create_table(
        "habit",
        sa.Column("id", sa.Text, primary_key=True),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("kind", sa.Text, nullable=False),
        sa.Column("unit", sa.Text, nullable=True),
        sa.Column("description", sa.Text, nullable=False),
        sa.Column("created_at", sa.BigInteger, nullable=False),
        sa.CheckConstraint("length(trim(name)) BETWEEN 1 AND 120", name="ck_habit_name"),
        sa.CheckConstraint("length(description) <= 500", name="ck_habit_description"),
        sa.CheckConstraint(
            "(kind = 'check' AND unit IS NULL) OR "
            "(kind = 'quantity' AND unit IS NOT NULL AND length(trim(unit)) BETWEEN 1 AND 40)",
            name="ck_habit_kind_unit",
        ),
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
