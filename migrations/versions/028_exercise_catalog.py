"""Add optional exercise definitions, without completion records."""
from alembic import op
import sqlalchemy as sa

revision = "028_exercise_catalog"
down_revision = "027_walk_mark"


def upgrade() -> None:
    op.create_table(
        "exercise",
        sa.Column("id", sa.Text, primary_key=True, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("kind", sa.Text, nullable=False),
        sa.Column("created_at", sa.BigInteger, nullable=False),
        sa.Column("revision", sa.BigInteger, nullable=False),
        sa.CheckConstraint("length(trim(name)) BETWEEN 1 AND 120", name="exercise_name_length"),
        sa.CheckConstraint("kind IN ('repetitions', 'time', 'check')", name="exercise_kind"),
        sa.CheckConstraint("revision >= 1", name="exercise_revision_positive"),
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
