from dataclasses import dataclass
from datetime import date, timedelta
from re import fullmatch
from typing import Annotated, Callable, ContextManager, Protocol
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, Field

from diary.application.errors import ApplicationError, NotFound, RevisionConflict
from diary.application.operations import (
    OperationAction, OperationInput, ReceiptResult, ReceiptStore, replay_receipt, save_receipt,
)
from diary.domain.habits import HabitDefinition, HabitKind, HabitMark, HabitMarkStatus, HabitRecord
from diary.domain.time import EPOCH, MOSCOW


class HabitInput(HabitDefinition, OperationInput):
    kind: HabitKind = Field(strict=False)


class HabitStore(Protocol):
    def all(self) -> list[HabitRecord]: ...
    def get(self, habit_id: str) -> HabitRecord | None: ...
    def marks(self, day: date, *, include_cleared: bool = False) -> list[HabitMark]: ...
    def mark(self, habit_id: str, day: date) -> HabitMark | None: ...
    def save_mark(self, mark: HabitMark) -> None: ...
    def add(self, record: HabitRecord) -> None: ...


class HabitUow(Protocol):
    habits: HabitStore
    receipts: ReceiptStore

    def commit(self) -> None: ...


HabitUowFactory = Callable[[], ContextManager[HabitUow]]


@dataclass
class ListHabits:
    uow: HabitUowFactory

    def execute(self) -> list[HabitRecord]:
        with self.uow() as uow:
            return uow.habits.all()


@dataclass
class CreateHabit:
    uow: HabitUowFactory
    clock: Callable[[], int]
    new_id: Callable[[], str]

    def execute(self, payload: HabitInput) -> ReceiptResult:
        action = OperationAction.CREATE_HABIT
        normalized = payload.model_dump(mode="json", exclude={"operation_id"})
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            now = self.clock()
            record = HabitRecord.model_validate(normalized | {"id": self.new_id(), "created_at": now})
            uow.habits.add(record)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized, record.id, 1, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


def parse_mark_day(value: object) -> date:
    if not isinstance(value, str) or not fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("Укажите дату в формате ГГГГ-ММ-ДД.")
    return date.fromisoformat(value)


MarkDay = Annotated[date, BeforeValidator(parse_mark_day)]


class HabitMarkInput(OperationInput):
    day: MarkDay
    status: HabitMarkStatus | None = Field(strict=False)
    expected_revision: int = Field(ge=0, le=9223372036854775806)


class InvalidHabitMark(ApplicationError):
    code = "validation"

    def __init__(self, message: str, field: str) -> None:
        super().__init__(message)
        self.field = field


def moscow_day(instant: int) -> date:
    return (EPOCH + timedelta(milliseconds=instant)).astimezone(MOSCOW).date()


class ClearedMarkRevision(BaseModel):
    habit_id: str
    revision: int


class HabitMarksDay(BaseModel):
    day: date
    marks: list[HabitMark]
    cleared_marks: list[ClearedMarkRevision]


@dataclass
class ListHabitMarks:
    uow: HabitUowFactory
    clock: Callable[[], int]

    def execute(self, day: date | None) -> HabitMarksDay:
        selected = day if day is not None else moscow_day(self.clock())
        with self.uow() as uow:
            marks = uow.habits.marks(selected, include_cleared=True)
            return HabitMarksDay(
                day=selected,
                marks=[mark for mark in marks if not mark.cleared],
                cleared_marks=[ClearedMarkRevision(habit_id=mark.habit_id, revision=mark.revision)
                               for mark in marks if mark.cleared],
            )


@dataclass
class SetHabitMark:
    uow: HabitUowFactory
    clock: Callable[[], int]
    new_id: Callable[[], str]

    def execute(self, habit_id: UUID, payload: HabitMarkInput) -> ReceiptResult:
        key = str(habit_id)
        action = OperationAction.SET_HABIT_MARK
        normalized = payload.model_dump(mode="json", exclude={"operation_id"}) | {"habit_id": key}
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            record = uow.habits.get(key)
            if record is None:
                raise NotFound("Привычка не найдена.")
            if record.kind != HabitKind.CHECK:
                raise InvalidHabitMark("Для привычки с количеством нужна количественная запись.", "status")
            now = self.clock()
            if not moscow_day(record.created_at) <= payload.day <= moscow_day(now):
                raise InvalidHabitMark("Выберите день от создания привычки до сегодня по Москве.", "day")
            current = uow.habits.mark(key, payload.day)
            revision = current.revision if current is not None else 0
            if payload.expected_revision != revision:
                raise RevisionConflict("Отметка уже изменилась. Обновите день и попробуйте снова.")
            status = payload.status
            if status is None:
                if current is None or current.cleared:
                    raise InvalidHabitMark("В этот день нет отметки для отмены.", "status")
                status = current.status
            mark = HabitMark(
                id=current.id if current is not None else self.new_id(),
                habit_id=key, day=payload.day, status=status, revision=revision + 1, updated_at=now,
                cleared=payload.status is None,
            )
            uow.habits.save_mark(mark)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized, mark.id, mark.revision, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)
