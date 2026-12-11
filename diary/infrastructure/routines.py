from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date

from sqlalchemy import Connection, Engine, delete, func, insert, select, update
from sqlalchemy.exc import SQLAlchemyError

from diary.application.errors import Unavailable
from diary.application.habits import HabitStore
from diary.application.operations import ReceiptStore
from diary.application.routines import RoutineCompletionHistoryEntry, RoutineCompletionTotals, RoutineStore, RoutineUow
from diary.domain.exercises import ExerciseKind
from diary.domain.routines import (
    RoutineCompletion, RoutineCompletionRecord, RoutineDuration, RoutineItem, RoutineItems, RoutineRecord, RoutineSnapshot,
    RoutineSnapshotItem,
)
from diary.infrastructure.habits import SqliteHabits
from diary.infrastructure.water import SqliteReceipts
from diary.tables import exercise, routine, routine_completion, routine_item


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

    def snapshot(self, routine_id: str) -> RoutineSnapshot | None:
        statement = (
            select(routine.c.name.label("routine_name"), exercise.c.id.label("exercise_id"),
                   exercise.c.name.label("name"), exercise.c.kind, routine_item.c.planned_count)
            .select_from(
                routine.join(routine_item, routine.c.id == routine_item.c.routine_id)
                .join(exercise, routine_item.c.exercise_id == exercise.c.id)
            )
            .where(routine.c.id == routine_id)
            .order_by(routine_item.c.position)
        )
        rows = self.connection.execute(statement).all()
        if not rows:
            return None
        return RoutineSnapshot(
            routine_id=routine_id,
            name=rows[0].routine_name,
            items=tuple(RoutineSnapshotItem(
                exercise_id=row.exercise_id, name=row.name, kind=ExerciseKind(row.kind),
                planned_count=row.planned_count,
            ) for row in rows),
        )

    def completion_totals(self, start: date, end: date) -> RoutineCompletionTotals:
        statement = select(
            func.count().label("completions"),
            func.count(routine_completion.c.minutes).label("completions_with_minutes"),
            func.sum(routine_completion.c.minutes).label("total_minutes"),
        ).select_from(routine_completion).where(
            routine_completion.c.cancelled_at.is_(None),
            routine_completion.c.day.between(start.isoformat(), end.isoformat()),
        )
        return RoutineCompletionTotals.model_validate(self.connection.execute(statement).mappings().one())

    def completion_history(self, routine_id: str, start: date, end: date) -> list[RoutineCompletionHistoryEntry]:
        statement = select(routine_completion.c.id, routine_completion.c.day, routine_completion.c.minutes).where(
            routine_completion.c.routine_id == routine_id,
            routine_completion.c.cancelled_at.is_(None),
            routine_completion.c.day.between(start.isoformat(), end.isoformat()),
        ).order_by(routine_completion.c.day.desc())
        return [
            RoutineCompletionHistoryEntry(id=row.id, day=date.fromisoformat(row.day), minutes=row.minutes)
            for row in self.connection.execute(statement)
        ]

    def active_completion(self, routine_id: str, day: date) -> RoutineCompletionRecord | None:
        statement = select(routine_completion).where(
            routine_completion.c.routine_id == routine_id,
            routine_completion.c.day == day.isoformat(),
            routine_completion.c.cancelled_at.is_(None),
        )
        row = self.connection.execute(statement).one_or_none()
        if row is None:
            return None
        return RoutineCompletionRecord(
            id=row.id, day=date.fromisoformat(row.day), minutes=row.minutes, habit_id=row.habit_id,
            snapshot=RoutineSnapshot.model_validate_json(row.snapshot), created_at=row.created_at,
            revision=row.revision,
        )

    def has_completion(self, routine_id: str, day: date) -> bool:
        statement = select(routine_completion.c.id).where(
            routine_completion.c.routine_id == routine_id, routine_completion.c.day == day.isoformat(),
            routine_completion.c.cancelled_at.is_(None),
        )
        return self.connection.execute(statement).scalar_one_or_none() is not None

    def add_completion(self, completion: RoutineCompletion) -> None:
        self.connection.execute(insert(routine_completion).values(
            id=completion.id, routine_id=completion.snapshot.routine_id, day=completion.day.isoformat(),
            minutes=completion.minutes, habit_id=completion.habit_id, snapshot=completion.snapshot.model_dump_json(),
            created_at=completion.created_at,
        ))

    def active_completion_revision(self, completion_id: str) -> int | None:
        statement = select(routine_completion.c.revision).where(
            routine_completion.c.id == completion_id, routine_completion.c.cancelled_at.is_(None),
        )
        return self.connection.execute(statement).scalar_one_or_none()

    def cancel_completion(self, completion_id: str, now: int, revision: int) -> None:
        self.connection.execute(update(routine_completion).where(routine_completion.c.id == completion_id).values(
            cancelled_at=now, revision=revision,
        ))

    def update_completion_minutes(self, completion_id: str, minutes: RoutineDuration | None, revision: int) -> None:
        self.connection.execute(update(routine_completion).where(
            routine_completion.c.id == completion_id, routine_completion.c.cancelled_at.is_(None),
        ).values(minutes=minutes, revision=revision))

    def completions(self) -> list[RoutineCompletion]:
        rows = self.connection.execute(select(routine_completion).where(
            routine_completion.c.cancelled_at.is_(None),
        ).order_by(
            routine_completion.c.day, routine_completion.c.routine_id,
        ))
        return [
            RoutineCompletion(id=row.id, day=date.fromisoformat(row.day), minutes=row.minutes, habit_id=row.habit_id,
                              snapshot=RoutineSnapshot.model_validate_json(row.snapshot), created_at=row.created_at)
            for row in rows
        ]

    def add(self, record: RoutineRecord) -> None:
        self.connection.execute(insert(routine).values(record.model_dump(exclude={"items"})))
        self._insert_items(record.id, record.items)

    def revision(self, routine_id: str) -> int | None:
        statement = select(routine.c.revision).where(routine.c.id == routine_id)
        return self.connection.execute(statement).scalar_one_or_none()

    def update_name(self, routine_id: str, name: str, revision: int) -> None:
        self.connection.execute(update(routine).where(routine.c.id == routine_id).values(name=name, revision=revision))

    def replace_items(self, routine_id: str, items: RoutineItems, revision: int) -> None:
        self.connection.execute(delete(routine_item).where(routine_item.c.routine_id == routine_id))
        self._insert_items(routine_id, items)
        self.connection.execute(update(routine).where(routine.c.id == routine_id).values(revision=revision))

    def _insert_items(self, routine_id: str, items: RoutineItems) -> None:
        self.connection.execute(insert(routine_item), [
            item.model_dump() | {"routine_id": routine_id, "position": position}
            for position, item in enumerate(items)
        ])


class SqliteRoutineUow:
    def __init__(self, connection: Connection) -> None:
        self.connection = connection
        self.routines: RoutineStore = SqliteRoutines(connection)
        self.habits: HabitStore = SqliteHabits(connection)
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
