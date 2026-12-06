"""Allow revision-checked corrections to reading entries."""
from alembic import op
import sqlalchemy as sa

revision = "021_reading_revision"
down_revision = "020_reading_entries"


def upgrade() -> None:
    op.add_column(
        "reading_entry",
        sa.Column("revision", sa.BigInteger, nullable=False, server_default="1"),
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
