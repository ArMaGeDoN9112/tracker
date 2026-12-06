"""Keep removed reading entries in history outside daily totals."""
from alembic import op
import sqlalchemy as sa

revision = "022_delete_reading_entry"
down_revision = "021_reading_revision"


def upgrade() -> None:
    op.add_column("reading_entry", sa.Column("deleted_at", sa.BigInteger, nullable=True))


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
