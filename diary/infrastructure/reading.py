from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date

from sqlalchemy import Connection, Engine, func, insert, select, update
from sqlalchemy.exc import SQLAlchemyError

from diary.application.errors import Unavailable
from diary.application.operations import ReceiptStore
from diary.application.reading import BookReadingStats, ReadingBookDayTotal, ReadingStore, ReadingUow
from diary.domain.reading import ReadingEntry, ReadingSkip
from diary.infrastructure.water import SqliteReceipts
from diary.tables import book, reading_entry, reading_skip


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

    def book_page_days(self, start: date, end: date) -> list[ReadingBookDayTotal]:
        query = select(
            reading_entry.c.day, reading_entry.c.book_id, func.sum(reading_entry.c.pages).label("pages"),
        ).where(
            reading_entry.c.day.between(start.isoformat(), end.isoformat()), reading_entry.c.deleted_at.is_(None),
        ).group_by(reading_entry.c.day, reading_entry.c.book_id)
        return [ReadingBookDayTotal.model_validate(row) for row in self.connection.execute(query).mappings()]

    def book_stats(self) -> list[BookReadingStats]:
        query = select(
            reading_entry.c.book_id, func.sum(reading_entry.c.pages).label("pages"),
            func.max(reading_entry.c.day).label("last_read_day"),
            func.min(reading_entry.c.day).label("first_read_day"),
            func.count(reading_entry.c.day.distinct()).label("reading_days"),
            func.count(reading_entry.c.id).label("reading_entries"),
        ).where(reading_entry.c.deleted_at.is_(None)).group_by(
            reading_entry.c.book_id,
        ).order_by(reading_entry.c.book_id)
        return [BookReadingStats.model_validate(row) for row in self.connection.execute(query).mappings()]

    def recent_entries(self, book_id: str, limit: int) -> list[ReadingEntry]:
        query = select(reading_entry).where(
            reading_entry.c.book_id == book_id, reading_entry.c.deleted_at.is_(None),
        ).order_by(
            reading_entry.c.day.desc(), reading_entry.c.created_at.desc(), reading_entry.c.id.desc(),
        ).limit(limit)
        return [ReadingEntry.model_validate(row) for row in self.connection.execute(query).mappings()]

    def skipped_days(self, start: date, end: date) -> set[date]:
        query = select(reading_skip.c.day).where(
            reading_skip.c.day.between(start.isoformat(), end.isoformat()), reading_skip.c.active.is_(True),
        )
        return {date.fromisoformat(row["day"]) for row in self.connection.execute(query).mappings()}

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


    def has_entries(self, day: date) -> bool:
        query = select(reading_entry.c.id).where(
            reading_entry.c.day == day.isoformat(), reading_entry.c.deleted_at.is_(None),
        ).limit(1)
        return self.connection.execute(query).scalar_one_or_none() is not None

    def skip(self, day: date) -> ReadingSkip | None:
        row = self.connection.execute(select(reading_skip).where(
            reading_skip.c.day == day.isoformat(),
        )).mappings().one_or_none()
        return ReadingSkip.model_validate(row) if row is not None else None

    def active_skips(self) -> list[ReadingSkip]:
        rows = self.connection.execute(select(reading_skip).where(
            reading_skip.c.active.is_(True),
        ).order_by(reading_skip.c.day)).mappings()
        return [ReadingSkip.model_validate(row) for row in rows]

    def save_skip(self, skip: ReadingSkip) -> None:
        if skip.revision == 1:
            self.connection.execute(insert(reading_skip).values(skip.model_dump(mode="json")))
        else:
            self.connection.execute(update(reading_skip).where(reading_skip.c.day == skip.day.isoformat()).values(
                active=skip.active, revision=skip.revision, updated_at=skip.updated_at,
            ))

    def clear_skip(self, day: date, now: int) -> None:
        self.connection.execute(update(reading_skip).where(
            reading_skip.c.day == day.isoformat(), reading_skip.c.active.is_(True),
        ).values(active=False, revision=reading_skip.c.revision + 1, updated_at=now))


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
