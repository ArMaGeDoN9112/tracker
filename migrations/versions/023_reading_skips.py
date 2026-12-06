"""Track explicit days without reading, retaining cleared revisions."""
from alembic import op
import sqlalchemy as sa

revision = "023_reading_skips"
down_revision = "022_delete_reading_entry"


def upgrade() -> None:
    op.create_table(
        "reading_skip",
        sa.Column("day", sa.Text, primary_key=True),
        sa.Column("id", sa.Text, nullable=False, unique=True),
        sa.Column("active", sa.Boolean(create_constraint=True, name="ck_reading_skip_active"), nullable=False),
        sa.Column("revision", sa.BigInteger, nullable=False),
        sa.Column("updated_at", sa.BigInteger, nullable=False),
        sa.CheckConstraint("revision >= 1", name="ck_reading_skip_revision"),
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
