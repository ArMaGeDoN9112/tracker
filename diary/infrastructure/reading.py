from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date

from sqlalchemy import Connection, Engine, insert, select, update
from sqlalchemy.exc import SQLAlchemyError

from diary.application.errors import Unavailable
from diary.application.operations import ReceiptStore
from diary.application.reading import ReadingStore, ReadingUow
from diary.domain.reading import ReadingEntry
from diary.infrastructure.water import SqliteReceipts
from diary.tables import book, reading_entry


@dataclass
class SqliteReading:
    connection: Connection

    def book_exists(self, book_id: str) -> bool:
        query = select(book.c.id).where(book.c.id == book_id)
        return self.connection.execute(query).scalar_one_or_none() is not None

    def entries(self, day: date | None = None, *, include_deleted: bool = False) -> list[ReadingEntry]:
        query = select(reading_entry).order_by(reading_entry.c.day, reading_entry.c.created_at, reading_entry.c.id)
        if not include_deleted:
            query = query.where(reading_entry.c.deleted_at.is_(None))
        if day is not None:
            query = query.where(reading_entry.c.day == day.isoformat())
        return [ReadingEntry.model_validate(row) for row in self.connection.execute(query).mappings()]

    def add(self, entry: ReadingEntry) -> None:
        self.connection.execute(insert(reading_entry).values(entry.model_dump(mode="json")))

    def get(self, entry_id: str) -> ReadingEntry | None:
        query = select(reading_entry).where(reading_entry.c.id == entry_id)
        row = self.connection.execute(query).mappings().one_or_none()
        return ReadingEntry.model_validate(row) if row is not None else None

    def update(self, entry: ReadingEntry) -> None:
        self.connection.execute(update(reading_entry).where(reading_entry.c.id == entry.id).values(
            pages=entry.pages, revision=entry.revision, deleted_at=entry.deleted_at,
        ))


class SqliteReadingUow:
    def __init__(self, connection: Connection) -> None:
        self.connection = connection
        self.reading: ReadingStore = SqliteReading(connection)
        self.receipts: ReceiptStore = SqliteReceipts(connection)

    def commit(self) -> None:
        self.connection.commit()


@contextmanager
def reading_uow(engine: Engine, *, write: bool = False) -> Generator[ReadingUow]:
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql("BEGIN IMMEDIATE" if write else "BEGIN")
            yield SqliteReadingUow(connection)
    except SQLAlchemyError as error:
        raise Unavailable() from error
