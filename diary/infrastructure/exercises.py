from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass

from sqlalchemy import Connection, Engine, insert, select, update
from sqlalchemy.exc import SQLAlchemyError

from diary.application.errors import Unavailable
from diary.application.exercises import ExerciseStore, ExerciseUow
from diary.application.operations import ReceiptStore
from diary.domain.exercises import ExerciseRecord
from diary.infrastructure.water import SqliteReceipts
from diary.tables import exercise


@dataclass
class SqliteExercises:
    connection: Connection

    def all(self) -> list[ExerciseRecord]:
        rows = self.connection.execute(select(exercise).order_by(exercise.c.created_at, exercise.c.id)).mappings()
        return [ExerciseRecord.model_validate(row) for row in rows]

    def add(self, record: ExerciseRecord) -> None:
        self.connection.execute(insert(exercise).values(record.model_dump(mode="json")))

    def get(self, identifier: str) -> ExerciseRecord | None:
        row = self.connection.execute(select(exercise).where(exercise.c.id == identifier)).mappings().one_or_none()
        return ExerciseRecord.model_validate(row) if row is not None else None

    def update_name(self, record: ExerciseRecord) -> None:
        self.connection.execute(update(exercise).where(exercise.c.id == record.id).values(
            name=record.name, revision=record.revision,
        ))


class SqliteExerciseUow:
    def __init__(self, connection: Connection) -> None:
        self.connection = connection
        self.exercises: ExerciseStore = SqliteExercises(connection)
        self.receipts: ReceiptStore = SqliteReceipts(connection)

    def commit(self) -> None:
        self.connection.commit()


@contextmanager
def exercise_uow(engine: Engine, *, write: bool = False) -> Generator[ExerciseUow]:
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql("BEGIN IMMEDIATE" if write else "BEGIN")
            yield SqliteExerciseUow(connection)
    except SQLAlchemyError as error:
        raise Unavailable() from error
