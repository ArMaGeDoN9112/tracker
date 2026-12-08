"""Add optional walk facts by Moscow calendar day."""
from alembic import op
import sqlalchemy as sa

revision = "027_walk_mark"
down_revision = "026_habit_revision"


def upgrade() -> None:
    op.create_table(
        "walk_mark",
        sa.Column("day", sa.Text, primary_key=True, nullable=False),
        sa.Column("id", sa.Text, unique=True, nullable=False),
        sa.Column("walked", sa.Boolean(create_constraint=True), nullable=False),
        sa.Column("revision", sa.BigInteger, nullable=False),
        sa.Column("updated_at", sa.BigInteger, nullable=False),
        sa.CheckConstraint("revision >= 1", name="walk_mark_revision_positive"),
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
