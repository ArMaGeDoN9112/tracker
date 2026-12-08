from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass

from sqlalchemy import Connection, Engine, insert, select
from sqlalchemy.exc import SQLAlchemyError

from diary.application.errors import Unavailable
from diary.application.operations import ReceiptStore
from diary.application.routines import RoutineStore, RoutineUow
from diary.domain.exercises import ExerciseKind
from diary.domain.routines import RoutineItem, RoutineRecord
from diary.infrastructure.water import SqliteReceipts
from diary.tables import exercise, routine, routine_item


@dataclass
class SqliteRoutines:
    connection: Connection

    def exercise_kinds(self, ids: set[str]) -> dict[str, ExerciseKind]:
        rows = self.connection.execute(select(exercise.c.id, exercise.c.kind).where(exercise.c.id.in_(ids)))
        return {row.id: ExerciseKind(row.kind) for row in rows}

    def all(self) -> list[RoutineRecord]:
        groups: dict[str, list[RoutineItem]] = {}
        for row in self.connection.execute(select(routine_item).order_by(
            routine_item.c.routine_id, routine_item.c.position,
        )):
            groups.setdefault(row.routine_id, []).append(
                RoutineItem(exercise_id=row.exercise_id, planned_count=row.planned_count),
            )
        return [
            RoutineRecord.model_validate(dict(row) | {"items": groups.get(row["id"], [])})
            for row in self.connection.execute(select(routine).order_by(routine.c.created_at, routine.c.id)).mappings()
        ]

    def add(self, record: RoutineRecord) -> None:
        self.connection.execute(insert(routine).values(record.model_dump(exclude={"items"})))
        self.connection.execute(insert(routine_item), [
            item.model_dump() | {"routine_id": record.id, "position": position}
            for position, item in enumerate(record.items)
        ])


class SqliteRoutineUow:
    def __init__(self, connection: Connection) -> None:
        self.connection = connection
        self.routines: RoutineStore = SqliteRoutines(connection)
        self.receipts: ReceiptStore = SqliteReceipts(connection)

    def commit(self) -> None:
        self.connection.commit()


@contextmanager
def routine_uow(engine: Engine, *, write: bool = False) -> Generator[RoutineUow]:
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql("BEGIN IMMEDIATE" if write else "BEGIN")
            yield SqliteRoutineUow(connection)
    except SQLAlchemyError as error:
        raise Unavailable() from error
