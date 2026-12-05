from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass

from sqlalchemy import Connection, Engine, insert, select
from sqlalchemy.exc import SQLAlchemyError

from diary.application.errors import Unavailable
from diary.application.habits import HabitStore, HabitUow
from diary.application.operations import ReceiptStore
from diary.domain.habits import HabitRecord
from diary.infrastructure.water import SqliteReceipts
from diary.tables import habit


@dataclass
class SqliteHabits:
    connection: Connection

    def all(self) -> list[HabitRecord]:
        rows = self.connection.execute(select(habit).order_by(habit.c.created_at, habit.c.id)).mappings()
        return [HabitRecord.model_validate(row) for row in rows]

    def add(self, record: HabitRecord) -> None:
        self.connection.execute(insert(habit).values(record.model_dump()))


class SqliteHabitUow:
    def __init__(self, connection: Connection) -> None:
        self.connection = connection
        self.habits: HabitStore = SqliteHabits(connection)
        self.receipts: ReceiptStore = SqliteReceipts(connection)

    def commit(self) -> None:
        self.connection.commit()


@contextmanager
def habit_uow(engine: Engine, *, write: bool = False) -> Generator[HabitUow]:
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql("BEGIN IMMEDIATE" if write else "BEGIN")
            yield SqliteHabitUow(connection)
    except SQLAlchemyError as error:
        raise Unavailable() from error
