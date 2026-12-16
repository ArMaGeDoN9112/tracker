from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date

from sqlalchemy import Connection, Engine, func, insert, select, update
from sqlalchemy.exc import SQLAlchemyError

from diary.application.activity import WalkStore, WalkTotals, WalkUow
from diary.application.errors import Unavailable
from diary.application.operations import ReceiptStore
from diary.domain.activity import WalkMark
from diary.infrastructure.water import SqliteReceipts
from diary.tables import walk_mark


@dataclass
class SqliteWalks:
    connection: Connection

    def get(self, day: date) -> WalkMark | None:
        row = self.connection.execute(select(walk_mark).where(
            walk_mark.c.day == day.isoformat(),
        )).mappings().one_or_none()
        return WalkMark.model_validate(row) if row is not None else None

    def save(self, mark: WalkMark) -> None:
        if mark.revision == 1:
            self.connection.execute(insert(walk_mark).values(mark.model_dump(mode="json")))
        else:
            self.connection.execute(update(walk_mark).where(walk_mark.c.day == mark.day.isoformat()).values(
                walked=mark.walked, revision=mark.revision, updated_at=mark.updated_at,
            ))

    def summarize_recorded_days(self, start: date, end: date) -> WalkTotals:
        row = self.connection.execute(
            select(func.count().label("walk_days"), func.max(walk_mark.c.day).label("last_walk_day")).where(
                walk_mark.c.day.between(start.isoformat(), end.isoformat()),
                walk_mark.c.walked.is_(True),
            ),
        ).mappings().one()
        return WalkTotals.model_validate(row)

    def recorded(self) -> list[WalkMark]:
        rows = self.connection.execute(select(walk_mark).where(
            walk_mark.c.walked.is_(True),
        ).order_by(walk_mark.c.day)).mappings()
        return [WalkMark.model_validate(row) for row in rows]


class SqliteWalkUow:
    def __init__(self, connection: Connection) -> None:
        self.connection = connection
        self.walks: WalkStore = SqliteWalks(connection)
        self.receipts: ReceiptStore = SqliteReceipts(connection)

    def commit(self) -> None:
        self.connection.commit()


@contextmanager
def walk_uow(engine: Engine, *, write: bool = False) -> Generator[WalkUow]:
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql("BEGIN IMMEDIATE" if write else "BEGIN")
            yield SqliteWalkUow(connection)
    except SQLAlchemyError as error:
        raise Unavailable() from error
