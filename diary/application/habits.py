from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from enum import StrEnum
from re import fullmatch
from typing import Annotated, Callable, ContextManager, Protocol
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, Field, field_validator

from diary.application.errors import ApplicationError, NotFound, RevisionConflict
from diary.application.operations import (
    OperationAction, OperationInput, ReceiptResult, ReceiptStore, RevisionInput, replay_receipt, save_receipt,
)
from diary.domain.habits import (
    HabitDefinition, HabitDescription, HabitKind, HabitLifecycleStatus, HabitMark, HabitMarkStatus, HabitMetadata, HabitQuantity,
    HabitRecord, HabitTransition, HabitUnit,
)
from diary.domain.precision import hundredths, rate_string
from diary.domain.time import EPOCH, MOSCOW


class HabitInput(HabitDefinition, OperationInput):
    kind: HabitKind = Field(strict=False)


class HabitMetadataInput(HabitMetadata, RevisionInput):
    description: HabitDescription


class HabitStore(Protocol):
    def all(self) -> list[HabitRecord]: ...
    def get(self, habit_id: str) -> HabitRecord | None: ...
    def latest_transition(self, habit_id: str, day: date | None = None) -> HabitTransition | None: ...
    def add_transition(self, transition: HabitTransition) -> None: ...
    def transitions(self, end: date | None = None) -> list[HabitTransition]: ...
    def marks(self, day: date, *, include_cleared: bool = False) -> list[HabitMark]: ...
    def mark(self, habit_id: str, day: date) -> HabitMark | None: ...
    def linked_marks(self, day: date) -> list[HabitMark]: ...
    def has_linked_mark(self, habit_id: str, day: date) -> bool: ...
    def save_mark(self, mark: HabitMark) -> None: ...
    def quantities(self, day: date, *, include_deleted: bool = False) -> list[HabitQuantity]: ...
    def add_quantity(self, record: HabitQuantity) -> None: ...
    def quantity(self, habit_id: str, quantity_id: str) -> HabitQuantity | None: ...
    def update_quantity(self, record: HabitQuantity) -> None: ...
    def mark_days(self, start: date, end: date) -> list[MarkedHabitDay]: ...
    def quantity_days(self, start: date, end: date) -> list[QuantityHabitDay]: ...
    def add(self, record: HabitRecord) -> None: ...
    def update_metadata(self, record: HabitRecord) -> None: ...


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


@dataclass
class EditHabitMetadata:
    uow: HabitUowFactory
    clock: Callable[[], int]

    def execute(self, habit_id: UUID, payload: HabitMetadataInput) -> ReceiptResult:
        identifier = str(habit_id)
        action = OperationAction.EDIT_HABIT_METADATA
        normalized: dict[str, object] = {
            "habit_id": identifier, **payload.model_dump(mode="json", exclude={"operation_id"}),
        }
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            record = uow.habits.get(identifier)
            if record is None:
                raise NotFound("Привычка не найдена.")
            if record.revision != payload.expected_revision:
                raise RevisionConflict("Карточка привычки уже изменилась. Обновите список и попробуйте ещё раз.")
            revised = record.model_copy(update={
                "name": payload.name, "description": payload.description, "revision": record.revision + 1,
            })
            uow.habits.update_metadata(revised)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized,
                                   revised.id, revised.revision, self.clock())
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


class InvalidHabitValue(ApplicationError):
    code = "validation"

    def __init__(self, message: str, field: str) -> None:
        super().__init__(message)
        self.field = field


def moscow_day(instant: int) -> date:
    return (EPOCH + timedelta(milliseconds=instant)).astimezone(MOSCOW).date()


def lifecycle_history(rows: list[HabitTransition]) -> dict[str, list[HabitTransition]]:
    result: dict[str, list[HabitTransition]] = {}
    for row in rows:
        result.setdefault(row.habit_id, []).append(row)
    for history in result.values():
        history.sort(key=lambda row: (row.effective_day, row.revision))
    return result


def lifecycle_at(history: list[HabitTransition], day: date) -> HabitLifecycleStatus:
    return next((row.status for row in reversed(history) if row.effective_day <= day), HabitLifecycleStatus.ACTIVE)


def require_active_day(store: HabitStore, habit_id: str, day: date) -> None:
    transition = store.latest_transition(habit_id, day)
    if transition is not None and transition.status != HabitLifecycleStatus.ACTIVE:
        raise InvalidHabitValue("В выбранный день привычка была на паузе или в архиве.", "day")


class ClearedMarkRevision(BaseModel):
    habit_id: str
    revision: int


class HabitMarkSource(StrEnum):
    HABIT = "habit"
    ROUTINE_COMPLETION = "routine_completion"


class HabitDayMark(BaseModel):
    mark: HabitMark
    source: HabitMarkSource

    @property
    def completion_id(self) -> str | None:
        # The projected mark's ID already is the completion ID, not another stored mark.
        return self.mark.id if self.source == HabitMarkSource.ROUTINE_COMPLETION else None


class HabitMarksDay(BaseModel):
    day: date
    marks: list[HabitDayMark]
    cleared_marks: list[ClearedMarkRevision]


@dataclass
class ListHabitMarks:
    uow: HabitUowFactory
    clock: Callable[[], int]

    def execute(self, day: date | None) -> HabitMarksDay:
        selected = day if day is not None else moscow_day(self.clock())
        with self.uow() as uow:
            manual = uow.habits.marks(selected, include_cleared=True)
            linked = uow.habits.linked_marks(selected)
            projected = {mark.habit_id for mark in linked}
            marks = [HabitDayMark(mark=mark, source=HabitMarkSource.ROUTINE_COMPLETION) for mark in linked]
            marks.extend(HabitDayMark(mark=mark, source=HabitMarkSource.HABIT)
                         for mark in manual if not mark.cleared)
            return HabitMarksDay(
                day=selected,
                marks=sorted(marks, key=lambda row: row.mark.habit_id),
                cleared_marks=[ClearedMarkRevision(habit_id=mark.habit_id, revision=mark.revision)
                               for mark in manual if mark.cleared and mark.habit_id not in projected],
            )


class MarkLinkedToRoutine(ApplicationError):
    code = "mark_linked_to_routine"
    field = "status"

    def __init__(self) -> None:
        super().__init__("День отмечен выполнением комплекса. Ручная отметка его не меняет.")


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
                raise InvalidHabitValue("Для привычки с количеством нужна количественная запись.", "status")
            now = self.clock()
            if not moscow_day(record.created_at) <= payload.day <= moscow_day(now):
                raise InvalidHabitValue("Выберите день от создания привычки до сегодня по Москве.", "day")
            require_active_day(uow.habits, key, payload.day)
            if uow.habits.has_linked_mark(key, payload.day):
                raise MarkLinkedToRoutine()
            current = uow.habits.mark(key, payload.day)
            revision = current.revision if current is not None else 0
            if payload.expected_revision != revision:
                raise RevisionConflict("Отметка уже изменилась. Обновите день и попробуйте снова.")
            status = payload.status
            if status is None:
                if current is None or current.cleared:
                    raise InvalidHabitValue("В этот день нет отметки для отмены.", "status")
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


class HabitAmountInput(OperationInput):
    amount: str = Field(max_length=32)

    @field_validator("amount")
    @classmethod
    def normalize_amount(cls, value: str) -> str:
        try:
            amount = hundredths(value)
            if amount > 0:
                return rate_string(amount)
        except ValueError:
            pass
        raise ValueError("Введите положительное количество до 21474836,47, с точностью до сотых.")


class HabitQuantityInput(HabitAmountInput):
    day: MarkDay


class EditHabitQuantityInput(HabitAmountInput, RevisionInput):
    pass


class HabitQuantityTotal(BaseModel):
    habit_id: str
    unit: HabitUnit
    amount: int


class HabitQuantitiesDay(BaseModel):
    day: date
    quantities: list[HabitQuantity]
    totals: list[HabitQuantityTotal]


@dataclass
class ListHabitQuantities:
    uow: HabitUowFactory
    clock: Callable[[], int]

    def execute(self, day: date | None) -> HabitQuantitiesDay:
        selected = day if day is not None else moscow_day(self.clock())
        with self.uow() as uow:
            quantities = uow.habits.quantities(selected)
        totals: dict[tuple[str, str], int] = {}
        for record in quantities:
            key = (record.habit_id, record.unit)
            totals[key] = totals.get(key, 0) + record.amount
        return HabitQuantitiesDay(day=selected, quantities=quantities, totals=[
            HabitQuantityTotal(habit_id=habit_id, unit=unit, amount=amount)
            for (habit_id, unit), amount in sorted(totals.items())
        ])


@dataclass
class AddHabitQuantity:
    uow: HabitUowFactory
    clock: Callable[[], int]
    new_id: Callable[[], str]

    def execute(self, habit_id: UUID, payload: HabitQuantityInput) -> ReceiptResult:
        key = str(habit_id)
        action = OperationAction.ADD_HABIT_QUANTITY
        normalized = payload.model_dump(mode="json", exclude={"operation_id"}) | {"habit_id": key}
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            record = uow.habits.get(key)
            if record is None:
                raise NotFound("Привычка не найдена.")
            if record.kind != HabitKind.QUANTITY or record.unit is None:
                raise InvalidHabitValue("Для этой привычки нужна отметка, а не количество.", "amount")
            now = self.clock()
            if not moscow_day(record.created_at) <= payload.day <= moscow_day(now):
                raise InvalidHabitValue("Выберите день от создания привычки до сегодня по Москве.", "day")
            require_active_day(uow.habits, key, payload.day)
            quantity = HabitQuantity(
                id=self.new_id(), habit_id=key, day=payload.day, amount=hundredths(payload.amount),
                unit=record.unit, created_at=now,
            )
            uow.habits.add_quantity(quantity)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized, quantity.id, 1, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


@dataclass
class EditHabitQuantity:
    uow: HabitUowFactory
    clock: Callable[[], int]

    def execute(self, habit_id: UUID, quantity_id: UUID, payload: EditHabitQuantityInput) -> ReceiptResult:
        key, identifier = str(habit_id), str(quantity_id)
        action = OperationAction.EDIT_HABIT_QUANTITY
        normalized = payload.model_dump(mode="json", exclude={"operation_id"}) | {"habit_id": key, "quantity_id": identifier}
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            record = uow.habits.quantity(key, identifier)
            if record is None or record.deleted_at is not None:
                raise NotFound("Запись количества не найдена.")
            if record.revision != payload.expected_revision:
                raise RevisionConflict("Запись уже изменилась. Откройте её снова и попробуйте ещё раз.")
            revised = record.model_copy(update={"amount": hundredths(payload.amount), "revision": record.revision + 1})
            uow.habits.update_quantity(revised)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized, revised.id, revised.revision, self.clock())
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


@dataclass
class DeleteHabitQuantity:
    uow: HabitUowFactory
    clock: Callable[[], int]

    def execute(self, habit_id: UUID, quantity_id: UUID, payload: RevisionInput) -> ReceiptResult:
        key, identifier = str(habit_id), str(quantity_id)
        action = OperationAction.DELETE_HABIT_QUANTITY
        normalized = {"habit_id": key, "quantity_id": identifier, "expected_revision": payload.expected_revision}
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            record = uow.habits.quantity(key, identifier)
            if record is None or record.deleted_at is not None:
                raise NotFound("Запись количества не найдена.")
            if record.revision != payload.expected_revision:
                raise RevisionConflict("Запись уже изменилась. Проверьте её перед удалением.")
            now = self.clock()
            revised = record.model_copy(update={"deleted_at": now, "revision": record.revision + 1})
            uow.habits.update_quantity(revised)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized, revised.id, revised.revision, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


class HabitDay(BaseModel):
    habit_id: str
    day: date


class MarkedHabitDay(HabitDay):
    status: HabitMarkStatus


class QuantityHabitDay(HabitDay):
    unit: HabitUnit
    amount: int


class HabitDayState(StrEnum):
    DONE = "done"
    NOT_DONE = "not_done"
    NO_RECORD = "no_record"


class HabitSummaryDay(BaseModel):
    day: date
    status: HabitDayState


class HabitPeriodQuantityTotal(BaseModel):
    unit: HabitUnit
    amount: str


class HabitSummaryItem(BaseModel):
    habit_id: str
    name: str
    kind: HabitKind
    unit: HabitUnit | None
    days: list[HabitSummaryDay]
    paused_days: list[date]
    done: int
    not_done: int
    no_record: int
    quantity_totals: list[HabitPeriodQuantityTotal]


class HabitSummary(BaseModel):
    start: date
    end: date
    habits: list[HabitSummaryItem]


@dataclass
class GetHabitSummary:
    uow: HabitUowFactory
    clock: Callable[[], int]

    def execute(self, days: int, end: date | None) -> HabitSummary:
        today = moscow_day(self.clock())
        last = end if end is not None else today
        if last > today:
            raise InvalidHabitValue("Окончание сводки не может быть позже сегодня по Москве.", "end")
        if not 1 <= days <= 31:
            raise InvalidHabitValue("Выберите от 1 до 31 дня.", "days")
        first = date.fromordinal(max(1, last.toordinal() - days + 1))
        with self.uow() as uow:
            habits = uow.habits.all()
            marks = {(row.habit_id, row.day): HabitDayState(row.status.value)
                     for row in uow.habits.mark_days(first, last)}
            quantity_days = uow.habits.quantity_days(first, last)
            transitions = lifecycle_history(uow.habits.transitions(last))

        quantities: dict[tuple[str, date], list[QuantityHabitDay]] = {}
        for row in quantity_days:
            quantities.setdefault((row.habit_id, row.day), []).append(row)
        result: list[HabitSummaryItem] = []
        for habit in habits:
            start = max(first, moscow_day(habit.created_at))
            if start > last:
                continue
            states: list[HabitSummaryDay] = []
            paused_days: list[date] = []
            totals: dict[str, int] = {}
            history = transitions.get(habit.id, [])
            for offset in range((last - start).days + 1):
                day = start + timedelta(days=offset)
                lifecycle = lifecycle_at(history, day)
                if lifecycle == HabitLifecycleStatus.PAUSED:
                    paused_days.append(day)
                if lifecycle != HabitLifecycleStatus.ACTIVE:
                    continue
                key = (habit.id, day)
                if habit.kind == HabitKind.CHECK:
                    status = marks.get(key, HabitDayState.NO_RECORD)
                else:
                    recorded = quantities.get(key, [])
                    status = HabitDayState.DONE if recorded else HabitDayState.NO_RECORD
                    for row in recorded:
                        totals[row.unit] = totals.get(row.unit, 0) + row.amount
                states.append(HabitSummaryDay(day=day, status=status))
            if not states:
                continue
            result.append(HabitSummaryItem(
                habit_id=habit.id, name=habit.name, kind=habit.kind, unit=habit.unit, days=states,
                paused_days=paused_days,
                done=sum(row.status == HabitDayState.DONE for row in states),
                not_done=sum(row.status == HabitDayState.NOT_DONE for row in states),
                no_record=sum(row.status == HabitDayState.NO_RECORD for row in states),
                quantity_totals=[HabitPeriodQuantityTotal(unit=unit, amount=rate_string(amount))
                                 for unit, amount in sorted(totals.items())],
            ))
        return HabitSummary(start=first, end=last, habits=result)
