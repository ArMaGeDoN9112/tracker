from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass

from sqlalchemy import Connection, Engine, insert, select, update
from sqlalchemy.exc import SQLAlchemyError

from diary.application.books import BookStore, BookUow
from diary.application.errors import Unavailable
from diary.application.operations import ReceiptStore
from diary.domain.books import BookRecord
from diary.infrastructure.water import SqliteReceipts
from diary.tables import book


@dataclass
class SqliteBooks:
    connection: Connection

    def all(self) -> list[BookRecord]:
        rows = self.connection.execute(select(book).order_by(book.c.created_at, book.c.id)).mappings()
        return [BookRecord.model_validate(row) for row in rows]

    def add(self, record: BookRecord) -> None:
        self.connection.execute(insert(book).values(record.model_dump(mode="json")))

    def get(self, book_id: str) -> BookRecord | None:
        row = self.connection.execute(select(book).where(book.c.id == book_id)).mappings().one_or_none()
        return BookRecord.model_validate(row) if row is not None else None

    def update_status(self, record: BookRecord) -> None:
        self.connection.execute(update(book).where(book.c.id == record.id).values(
            status=record.status.value, revision=record.revision,
        ))

    def update_metadata(self, record: BookRecord) -> None:
        self.connection.execute(update(book).where(book.c.id == record.id).values(
            title=record.title, author=record.author, total_pages=record.total_pages, revision=record.revision,
        ))


class SqliteBookUow:
    def __init__(self, connection: Connection) -> None:
        self.connection = connection
        self.books: BookStore = SqliteBooks(connection)
        self.receipts: ReceiptStore = SqliteReceipts(connection)

    def commit(self) -> None:
        self.connection.commit()


@contextmanager
def book_uow(engine: Engine, *, write: bool = False) -> Generator[BookUow]:
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql("BEGIN IMMEDIATE" if write else "BEGIN")
            yield SqliteBookUow(connection)
    except SQLAlchemyError as error:
        raise Unavailable() from error
