from dataclasses import dataclass
from datetime import date
from typing import Callable, ContextManager, Protocol
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from diary.application.errors import ApplicationError, NotFound, RevisionConflict
from diary.application.habits import HabitStore, InvalidHabitValue, MarkDay, moscow_day, require_active_day
from diary.application.operations import (
    OperationAction, OperationInput, ReceiptResult, ReceiptStore, RevisionInput, replay_receipt, save_receipt,
)
from diary.domain.exercises import ExerciseKind
from diary.domain.habits import HabitKind
from diary.domain.routines import (
    RoutineCompletion, RoutineCompletionRecord, RoutineDefinition, RoutineDuration, RoutineItems, RoutineName, RoutineRecord,
    RoutineSnapshot,
)


class RoutineInput(RoutineDefinition, OperationInput):
    pass


class RoutineRenameInput(RevisionInput):
    name: RoutineName


class RoutineItemsInput(RevisionInput):
    items: RoutineItems


class RoutineCompletionTotals(BaseModel):
    completions: int
    completions_with_minutes: int
    total_minutes: int | None


class RoutineCompletionSummary(RoutineCompletionTotals):
    start: date
    end: date


class RoutineCompletionHistoryEntry(BaseModel):
    id: str
    day: date
    minutes: RoutineDuration | None


class RoutineCompletionHistory(BaseModel):
    routine_id: UUID
    start: date
    end: date
    completions: list[RoutineCompletionHistoryEntry]


class RoutineStore(Protocol):
    def all(self) -> list[RoutineRecord]: ...
    def snapshot(self, routine_id: str) -> RoutineSnapshot | None: ...
    def completion_totals(self, start: date, end: date) -> RoutineCompletionTotals: ...
    def completion_history(self, routine_id: str, start: date, end: date) -> list[RoutineCompletionHistoryEntry]: ...
    def active_completion(self, routine_id: str, day: date) -> RoutineCompletionRecord | None: ...
    def has_completion(self, routine_id: str, day: date) -> bool: ...
    def active_completion_revision(self, completion_id: str) -> int | None: ...
    def cancel_completion(self, completion_id: str, now: int, revision: int) -> None: ...
    def update_completion_minutes(self, completion_id: str, minutes: RoutineDuration | None,
                                  revision: int) -> None: ...
    def add_completion(self, completion: RoutineCompletion) -> None: ...
    def add(self, routine: RoutineRecord) -> None: ...
    def revision(self, routine_id: str) -> int | None: ...
    def update_name(self, routine_id: str, name: RoutineName, revision: int) -> None: ...
    def replace_items(self, routine_id: str, items: RoutineItems, revision: int) -> None: ...
    def exercise_kinds(self, ids: set[str]) -> dict[str, ExerciseKind]: ...


class RoutineUow(Protocol):
    routines: RoutineStore
    habits: HabitStore
    receipts: ReceiptStore

    def commit(self) -> None: ...


RoutineUowFactory = Callable[[], ContextManager[RoutineUow]]


@dataclass
class ListRoutines:
    uow: RoutineUowFactory

    def execute(self) -> list[RoutineRecord]:
        with self.uow() as uow:
            return uow.routines.all()


@dataclass
class CreateRoutine:
    uow: RoutineUowFactory
    clock: Callable[[], int]
    new_id: Callable[[], str]

    def execute(self, payload: RoutineInput) -> ReceiptResult:
        action = OperationAction.CREATE_ROUTINE
        normalized = payload.model_dump(mode="json", exclude={"operation_id"})
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            require_valid_items(uow.routines, payload.items)
            now = self.clock()
            routine = RoutineRecord(id=self.new_id(), name=payload.name, items=payload.items, created_at=now)
            uow.routines.add(routine)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized,
                                   routine.id, routine.revision, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


@dataclass
class RenameRoutine:
    uow: RoutineUowFactory
    clock: Callable[[], int]

    def execute(self, routine_id: UUID, payload: RoutineRenameInput) -> ReceiptResult:
        identifier = str(routine_id)
        action = OperationAction.RENAME_ROUTINE
        normalized: dict[str, object] = {
            "routine_id": identifier, **payload.model_dump(mode="json", exclude={"operation_id"}),
        }
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            revision = uow.routines.revision(identifier)
            if revision is None:
                raise NotFound("Комплекс не найден.")
            if revision != payload.expected_revision:
                raise RevisionConflict("Комплекс уже изменился. Обновите список перед правкой.")
            uow.routines.update_name(identifier, payload.name, revision + 1)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized,
                                   identifier, revision + 1, self.clock())
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


@dataclass
class UpdateRoutineItems:
    uow: RoutineUowFactory
    clock: Callable[[], int]

    def execute(self, routine_id: UUID, payload: RoutineItemsInput) -> ReceiptResult:
        identifier = str(routine_id)
        action = OperationAction.UPDATE_ROUTINE_ITEMS
        normalized: dict[str, object] = {
            "routine_id": identifier, **payload.model_dump(mode="json", exclude={"operation_id"}),
        }
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            revision = uow.routines.revision(identifier)
            if revision is None:
                raise NotFound("Комплекс не найден.")
            if revision != payload.expected_revision:
                raise RevisionConflict("Комплекс уже изменился. Обновите список перед правкой.")
            require_valid_items(uow.routines, payload.items)
            uow.routines.replace_items(identifier, payload.items, revision + 1)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized,
                                   identifier, revision + 1, self.clock())
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


def require_valid_items(store: RoutineStore, items: RoutineItems) -> None:
    kinds = store.exercise_kinds({item.exercise_id for item in items})
    for item in items:
        kind = kinds.get(item.exercise_id)
        if kind is None:
            raise NotFound("Упражнение не найдено.")
        if kind == ExerciseKind.CHECK and item.planned_count is not None:
            raise InvalidRoutinePlan()


class InvalidRoutinePlan(ApplicationError):
    code = "validation"
    field = "planned_count"

    def __init__(self) -> None:
        super().__init__("Для упражнения с отметкой плановое количество не задаётся.")


class FutureRoutineSummaryEnd(ApplicationError):
    code = "validation"
    field = "end"

    def __init__(self) -> None:
        super().__init__("Конец периода не может быть позже сегодня по Москве.")


@dataclass
class GetRoutineCompletionDay:
    uow: RoutineUowFactory

    def execute(self, routine_id: UUID, day: date) -> RoutineCompletionRecord | None:
        identifier = str(routine_id)
        with self.uow() as uow:
            completion = uow.routines.active_completion(identifier, day)
            if completion is None and uow.routines.revision(identifier) is None:
                raise NotFound("Комплекс не найден.")
            return completion


def completion_period(today: date, days: int, end: date | None) -> tuple[date, date]:
    last = end if end is not None else today
    if last > today:
        raise FutureRoutineSummaryEnd()
    return date.fromordinal(max(1, last.toordinal() - (days - 1))), last


@dataclass
class GetRoutineCompletionHistory:
    uow: RoutineUowFactory
    clock: Callable[[], int]

    def execute(self, routine_id: UUID, days: int, end: date | None) -> RoutineCompletionHistory:
        first, last = completion_period(moscow_day(self.clock()), days, end)
        identifier = str(routine_id)
        with self.uow() as uow:
            if uow.routines.revision(identifier) is None:
                raise NotFound("Комплекс не найден.")
            entries = uow.routines.completion_history(identifier, first, last)
        return RoutineCompletionHistory(routine_id=routine_id, start=first, end=last, completions=entries)


@dataclass
class GetRoutineCompletionSummary:
    uow: RoutineUowFactory
    clock: Callable[[], int]

    def execute(self, days: int, end: date | None) -> RoutineCompletionSummary:
        first, last = completion_period(moscow_day(self.clock()), days, end)
        with self.uow() as uow:
            totals = uow.routines.completion_totals(first, last)
        return RoutineCompletionSummary(
            start=first, end=last, completions=totals.completions,
            completions_with_minutes=totals.completions_with_minutes, total_minutes=totals.total_minutes,
        )


class RoutineCompletionInput(OperationInput):
    routine_id: str = Field(json_schema_extra={"format": "uuid"})
    habit_id: str | None = Field(default=None, json_schema_extra={"format": "uuid"})
    day: MarkDay
    minutes: RoutineDuration | None = None

    @field_validator("routine_id")
    @classmethod
    def normalize_id(cls, value: str) -> str:
        return str(UUID(value))

    @field_validator("habit_id")
    @classmethod
    def normalize_habit_id(cls, value: str | None) -> str | None:
        return str(UUID(value)) if value is not None else None


class FutureCompletionDay(ApplicationError):
    code = "validation"
    field = "day"

    def __init__(self) -> None:
        super().__init__("Нельзя отметить комплекс на будущий московский день.")


class RoutineAlreadyCompleted(ApplicationError):
    code = "routine_already_completed"
    field = "day"

    def __init__(self) -> None:
        super().__init__("На этот день комплекс уже отмечен.")


class RoutineHabitDayOccupied(ApplicationError):
    code = "routine_habit_day_occupied"
    field = "habit_id"

    def __init__(self) -> None:
        super().__init__("У этой привычки уже есть отметка за выбранный день.")


def require_linkable_habit(store: HabitStore, key: str, day: date) -> None:
    habit = store.get(key)
    if habit is None:
        raise NotFound("Привычка не найдена.")
    if habit.kind != HabitKind.CHECK:
        raise InvalidHabitValue("Для комплекса выберите привычку с отметкой, а не с количеством.", "habit_id")
    if day < moscow_day(habit.created_at):
        raise InvalidHabitValue("Выберите день не раньше создания привычки по Москве.", "day")
    require_active_day(store, key, day)
    manual = store.mark(key, day)
    if (manual is not None and not manual.cleared) or store.has_linked_mark(key, day):
        raise RoutineHabitDayOccupied()


@dataclass
class CompleteRoutine:
    uow: RoutineUowFactory
    clock: Callable[[], int]
    new_id: Callable[[], str]

    def execute(self, payload: RoutineCompletionInput) -> ReceiptResult:
        action = OperationAction.COMPLETE_ROUTINE
        # Unlinked v18 receipts must keep their original hash, including null minutes.
        exclude = {"operation_id", "habit_id"} if payload.habit_id is None else {"operation_id"}
        normalized = payload.model_dump(mode="json", exclude=exclude)
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            now = self.clock()
            if payload.day > moscow_day(now):
                raise FutureCompletionDay()
            if uow.routines.has_completion(payload.routine_id, payload.day):
                raise RoutineAlreadyCompleted()
            snapshot = uow.routines.snapshot(payload.routine_id)
            if snapshot is None:
                raise NotFound("Комплекс не найден.")
            if payload.habit_id is not None:
                require_linkable_habit(uow.habits, payload.habit_id, payload.day)
            completion = RoutineCompletion(id=self.new_id(), day=payload.day, minutes=payload.minutes,
                                           habit_id=payload.habit_id, snapshot=snapshot, created_at=now)
            uow.routines.add_completion(completion)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized, completion.id, 1, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


class CancelRoutineCompletionInput(RevisionInput):
    completion_id: str = Field(json_schema_extra={"format": "uuid"})

    @field_validator("completion_id")
    @classmethod
    def normalize_id(cls, value: str) -> str:
        return str(UUID(value))


@dataclass
class CancelRoutineCompletion:
    uow: RoutineUowFactory
    clock: Callable[[], int]

    def execute(self, payload: CancelRoutineCompletionInput) -> ReceiptResult:
        action = OperationAction.CANCEL_ROUTINE_COMPLETION
        normalized = payload.model_dump(mode="json", exclude={"operation_id"})
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            revision = uow.routines.active_completion_revision(payload.completion_id)
            if revision is None:
                raise NotFound("Действующая отметка комплекса не найдена.")
            if revision != payload.expected_revision:
                raise RevisionConflict("Обновите день, чтобы получить текущую редакцию отметки.")
            now = self.clock()
            uow.routines.cancel_completion(payload.completion_id, now, revision + 1)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized,
                                   payload.completion_id, revision + 1, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


class RoutineCompletionMinutesInput(RevisionInput):
    minutes: RoutineDuration | None


@dataclass
class UpdateRoutineCompletionMinutes:
    uow: RoutineUowFactory
    clock: Callable[[], int]

    def execute(self, completion_id: UUID, payload: RoutineCompletionMinutesInput) -> ReceiptResult:
        identifier = str(completion_id)
        action = OperationAction.UPDATE_ROUTINE_COMPLETION_MINUTES
        normalized: dict[str, object] = {
            "completion_id": identifier, **payload.model_dump(mode="json", exclude={"operation_id"}),
        }
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            revision = uow.routines.active_completion_revision(identifier)
            if revision is None:
                raise NotFound("Действующая отметка комплекса не найдена.")
            if revision != payload.expected_revision:
                raise RevisionConflict("Обновите день, чтобы получить текущую редакцию отметки.")
            uow.routines.update_completion_minutes(identifier, payload.minutes, revision + 1)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized,
                                   identifier, revision + 1, self.clock())
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)
