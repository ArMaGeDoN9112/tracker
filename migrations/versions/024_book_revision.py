"""Add revision checks for changes to a book card."""
from alembic import op
import sqlalchemy as sa

revision = "024_book_revision"
down_revision = "023_reading_skips"


def upgrade() -> None:
    op.add_column(
        "book",
        sa.Column("revision", sa.BigInteger, nullable=False, server_default="1"),
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
