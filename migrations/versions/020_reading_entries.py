"""Track reading sessions by book and Moscow date."""
from alembic import op
import sqlalchemy as sa

revision = "020_reading_entries"
down_revision = "019_books"


def upgrade() -> None:
    op.create_table(
        "reading_entry",
        sa.Column("id", sa.Text, primary_key=True),
        sa.Column("book_id", sa.Text, sa.ForeignKey("book.id"), nullable=False),
        sa.Column("day", sa.Text, nullable=False),
        sa.Column("pages", sa.Integer, nullable=False),
        sa.Column("created_at", sa.BigInteger, nullable=False),
        sa.CheckConstraint("typeof(pages) = 'integer' AND pages BETWEEN 1 AND 2147483647", name="ck_reading_pages"),
    )
    op.create_index("ix_reading_entry_day_order", "reading_entry", ["day", "created_at", "id"])


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
