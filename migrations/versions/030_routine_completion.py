"""Store one routine completion and its historical snapshot per day."""
from alembic import op
import sqlalchemy as sa

revision = "030_routine_completion"
down_revision = "029_routine_catalog"


def upgrade() -> None:
    op.create_table(
        "routine_completion",
        sa.Column("id", sa.Text, primary_key=True, nullable=False),
        sa.Column("routine_id", sa.Text, sa.ForeignKey("routine.id"), nullable=False),
        sa.Column("day", sa.Text, nullable=False),
        sa.Column("minutes", sa.Integer, nullable=True),
        sa.Column("snapshot", sa.Text, nullable=False),
        sa.Column("created_at", sa.BigInteger, nullable=False),
        sa.UniqueConstraint("routine_id", "day", name="routine_completion_one_per_day"),
        sa.CheckConstraint("minutes BETWEEN 1 AND 1440", name="routine_completion_minutes"),
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
