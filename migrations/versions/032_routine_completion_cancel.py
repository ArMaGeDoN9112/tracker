"""Preserve cancelled snapshots while freeing the day for a new completion."""
from alembic import op
import sqlalchemy as sa

revision = "032_routine_completion_cancel"
down_revision = "031_routine_habit_link"


def upgrade() -> None:
    with op.batch_alter_table("routine_completion", recreate="always") as batch:
        batch.drop_constraint("routine_completion_one_per_day", type_="unique")
        batch.drop_index("routine_completion_one_habit_per_day")
        batch.add_column(sa.Column("cancelled_at", sa.BigInteger, nullable=True))
        batch.add_column(sa.Column("revision", sa.Integer, nullable=False, server_default="1"))
    active = sa.column("cancelled_at").is_(None)
    op.create_index("routine_completion_one_per_day", "routine_completion", ["routine_id", "day"],
                    unique=True, sqlite_where=active)
    op.create_index("routine_completion_one_habit_per_day", "routine_completion", ["habit_id", "day"],
                    unique=True, sqlite_where=active & sa.column("habit_id").is_not(None))


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup instead of deleting diary data.")
