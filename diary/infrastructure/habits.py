from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date

from sqlalchemy import Connection, Engine, func, insert, literal, select, update, union_all
from sqlalchemy.exc import SQLAlchemyError

from diary.application.errors import Unavailable
from diary.application.habits import HabitStore, HabitUow, MarkedHabitDay, QuantityHabitDay
from diary.application.operations import ReceiptStore
from diary.domain.habits import HabitMark, HabitMarkStatus, HabitQuantity, HabitRecord, HabitTransition
from diary.infrastructure.water import SqliteReceipts
from diary.tables import habit, habit_mark, habit_quantity, habit_transition, routine_completion


@dataclass
class SqliteHabits:
    connection: Connection

    def all(self) -> list[HabitRecord]:
        rows = self.connection.execute(select(habit).order_by(habit.c.created_at, habit.c.id)).mappings()
        return [HabitRecord.model_validate(row) for row in rows]

    def add(self, record: HabitRecord) -> None:
        self.connection.execute(insert(habit).values(record.model_dump()))

    def get(self, habit_id: str) -> HabitRecord | None:
        row = self.connection.execute(select(habit).where(habit.c.id == habit_id)).mappings().one_or_none()
        return HabitRecord.model_validate(row) if row is not None else None

    def update_metadata(self, record: HabitRecord) -> None:
        self.connection.execute(update(habit).where(habit.c.id == record.id).values(
            name=record.name, description=record.description, revision=record.revision,
        ))

    def latest_transition(self, habit_id: str, day: date | None = None) -> HabitTransition | None:
        query = select(habit_transition).where(habit_transition.c.habit_id == habit_id)
        if day is not None:
            query = query.where(habit_transition.c.effective_day <= day.isoformat())
        query = query.order_by(habit_transition.c.effective_day.desc(), habit_transition.c.revision.desc()).limit(1)
        row = self.connection.execute(query).mappings().one_or_none()
        return HabitTransition.model_validate(row) if row is not None else None

    def transitions(self, end: date | None = None) -> list[HabitTransition]:
        query = select(habit_transition).order_by(
            habit_transition.c.habit_id, habit_transition.c.effective_day, habit_transition.c.revision,
        )
        if end is not None:
            query = query.where(habit_transition.c.effective_day <= end.isoformat())
        return [HabitTransition.model_validate(row) for row in self.connection.execute(query).mappings()]

    def add_transition(self, transition: HabitTransition) -> None:
        self.connection.execute(insert(habit_transition).values(transition.model_dump(mode="json")))

    def marks(self, day: date | None = None, *, include_cleared: bool = False) -> list[HabitMark]:
        query = select(habit_mark).order_by(habit_mark.c.day, habit_mark.c.habit_id)
        if not include_cleared:
            query = query.where(habit_mark.c.cleared.is_(False))
        if day is not None:
            query = query.where(habit_mark.c.day == day.isoformat())
        return [HabitMark.model_validate(row) for row in self.connection.execute(query).mappings()]

    def mark(self, habit_id: str, day: date) -> HabitMark | None:
        row = self.connection.execute(select(habit_mark).where(
            habit_mark.c.habit_id == habit_id, habit_mark.c.day == day.isoformat(),
        )).mappings().one_or_none()
        return HabitMark.model_validate(row) if row is not None else None

    def linked_marks(self, day: date) -> list[HabitMark]:
        done = HabitMarkStatus.DONE
        query = select(
            routine_completion.c.id, routine_completion.c.habit_id, routine_completion.c.day,
            routine_completion.c.created_at.label("updated_at"),
        ).where(
            routine_completion.c.day == day.isoformat(), routine_completion.c.habit_id.is_not(None),
            routine_completion.c.cancelled_at.is_(None),
        )
        return [
            HabitMark(id=row.id, habit_id=row.habit_id, day=date.fromisoformat(row.day), status=done,
                      revision=1, updated_at=row.updated_at)
            for row in self.connection.execute(query)
        ]

    def has_linked_mark(self, habit_id: str, day: date) -> bool:
        query = select(routine_completion.c.id).where(
            routine_completion.c.habit_id == habit_id, routine_completion.c.day == day.isoformat(),
            routine_completion.c.cancelled_at.is_(None),
        )
        return self.connection.execute(query).scalar_one_or_none() is not None

    def save_mark(self, mark: HabitMark) -> None:
        if mark.revision == 1:
            self.connection.execute(insert(habit_mark).values(mark.model_dump(mode="json")))
        else:
            self.connection.execute(update(habit_mark).where(habit_mark.c.id == mark.id).values(
                status=mark.status.value, revision=mark.revision, updated_at=mark.updated_at, cleared=mark.cleared,
            ))

    def quantities(self, day: date | None = None, *, include_deleted: bool = False) -> list[HabitQuantity]:
        query = select(habit_quantity).order_by(habit_quantity.c.day, habit_quantity.c.created_at, habit_quantity.c.id)
        if not include_deleted:
            query = query.where(habit_quantity.c.deleted_at.is_(None))
        if day is not None:
            query = query.where(habit_quantity.c.day == day.isoformat())
        return [HabitQuantity.model_validate(row) for row in self.connection.execute(query).mappings()]

    def add_quantity(self, record: HabitQuantity) -> None:
        self.connection.execute(insert(habit_quantity).values(record.model_dump(mode="json")))

    def quantity(self, habit_id: str, quantity_id: str) -> HabitQuantity | None:
        row = self.connection.execute(select(habit_quantity).where(
            habit_quantity.c.habit_id == habit_id, habit_quantity.c.id == quantity_id,
        )).mappings().one_or_none()
        return HabitQuantity.model_validate(row) if row is not None else None

    def update_quantity(self, record: HabitQuantity) -> None:
        self.connection.execute(update(habit_quantity).where(
            habit_quantity.c.habit_id == record.habit_id, habit_quantity.c.id == record.id,
        ).values(amount=record.amount, revision=record.revision, deleted_at=record.deleted_at))

    def mark_days(self, start: date, end: date) -> list[MarkedHabitDay]:
        query = select(habit_mark.c.habit_id, habit_mark.c.day, habit_mark.c.status).where(
            habit_mark.c.cleared.is_(False), habit_mark.c.day.between(start.isoformat(), end.isoformat()),
        )
        linked = select(
            routine_completion.c.habit_id, routine_completion.c.day,
            literal(HabitMarkStatus.DONE.value).label("status"),
        ).where(
            routine_completion.c.habit_id.is_not(None),
            routine_completion.c.day.between(start.isoformat(), end.isoformat()),
            routine_completion.c.cancelled_at.is_(None),
        )
        return [MarkedHabitDay.model_validate(row) for row in self.connection.execute(union_all(query, linked)).mappings()]

    def quantity_days(self, start: date, end: date) -> list[QuantityHabitDay]:
        query = select(
            habit_quantity.c.habit_id, habit_quantity.c.day, habit_quantity.c.unit,
            func.sum(habit_quantity.c.amount).label("amount"),
        ).where(
            habit_quantity.c.deleted_at.is_(None), habit_quantity.c.day.between(start.isoformat(), end.isoformat()),
        ).group_by(habit_quantity.c.habit_id, habit_quantity.c.day, habit_quantity.c.unit)
        return [QuantityHabitDay.model_validate(row) for row in self.connection.execute(query).mappings()]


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
