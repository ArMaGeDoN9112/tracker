"""Add the owner's reading catalog."""
from alembic import op
import sqlalchemy as sa

revision = "019_books"
down_revision = "018_delete_habit_qty"


def upgrade() -> None:
    op.create_table(
        "book",
        sa.Column("id", sa.Text, primary_key=True),
        sa.Column("title", sa.Text, nullable=False),
        sa.Column("author", sa.Text, nullable=False),
        sa.Column("total_pages", sa.Integer, nullable=True),
        sa.Column("status", sa.Text, nullable=False),
        sa.Column("created_at", sa.BigInteger, nullable=False),
        sa.CheckConstraint("length(trim(title)) BETWEEN 1 AND 200", name="ck_book_title"),
        sa.CheckConstraint("length(trim(author)) BETWEEN 1 AND 200", name="ck_book_author"),
        sa.CheckConstraint(
            "total_pages IS NULL OR (typeof(total_pages) = 'integer' AND total_pages BETWEEN 1 AND 2147483647)",
            name="ck_book_total_pages",
        ),
        sa.CheckConstraint(
            "status IN ('want_to_read', 'reading', 'finished', 'paused')", name="ck_book_status",
        ),
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
