from dataclasses import dataclass
from datetime import date, timedelta
from typing import Callable, Protocol
from uuid import UUID

from pydantic import BaseModel, Field

from diary.application.errors import NotFound, RevisionConflict
from diary.application.habits import HabitUowFactory, InvalidHabitValue, MarkDay, lifecycle_at, lifecycle_history, moscow_day
from diary.application.operations import OperationAction, OperationInput, ReceiptResult, replay_receipt, save_receipt
from diary.domain.habits import HabitLifecycleStatus, HabitRecord, HabitTransition


class HabitTransitionStore(Protocol):
    def latest_transition(self, habit_id: str, day: date | None = None) -> HabitTransition | None: ...
    def add_transition(self, transition: HabitTransition) -> None: ...


@dataclass
class PlanHabitTransition:
    """Store a transition inside the caller’s write transaction."""

    store: HabitTransitionStore

    def execute(
        self, habit: HabitRecord, status: HabitLifecycleStatus, expected_revision: int,
        effective_day: date, now: int,
    ) -> HabitTransition:
        tomorrow = moscow_day(now) + timedelta(days=1)
        if effective_day != tomorrow:
            raise InvalidHabitValue("Изменение применяется с завтрашнего дня по Москве.", "effective_day")
        latest = self.store.latest_transition(habit.id)
        revision = latest.revision if latest is not None else 0
        if expected_revision != revision:
            raise RevisionConflict("Состояние привычки уже изменилось. Обновите список и попробуйте ещё раз.")
        if effective_day < moscow_day(habit.created_at) or (
            latest is not None and effective_day < latest.effective_day
        ):
            raise InvalidHabitValue("Нельзя изменить прошлое состояние привычки.", "effective_day")
        current = latest.status if latest is not None else HabitLifecycleStatus.ACTIVE
        if current == status:
            raise InvalidHabitValue("Это состояние уже установлено.", "status")
        transition = HabitTransition(
            habit_id=habit.id, effective_day=effective_day, status=status,
            revision=revision + 1, created_at=now,
        )
        self.store.add_transition(transition)
        return transition


@dataclass
class ReadHabitLifecycle:
    store: HabitTransitionStore

    def execute(self, habit: HabitRecord, day: date) -> HabitLifecycleStatus | None:
        if day < moscow_day(habit.created_at):
            return None
        transition = self.store.latest_transition(habit.id, day)
        return transition.status if transition is not None else HabitLifecycleStatus.ACTIVE


class HabitTransitionInput(OperationInput):
    status: HabitLifecycleStatus = Field(strict=False)
    expected_revision: int = Field(ge=0, le=9223372036854775806)
    effective_day: MarkDay


@dataclass
class ScheduleHabitLifecycle:
    uow: HabitUowFactory
    clock: Callable[[], int]

    def execute(self, habit_id: UUID, payload: HabitTransitionInput) -> ReceiptResult:
        key = str(habit_id)
        action = OperationAction.PLAN_HABIT_TRANSITION
        normalized = payload.model_dump(mode="json", exclude={"operation_id"}) | {"habit_id": key}
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            record = uow.habits.get(key)
            if record is None:
                raise NotFound("Привычка не найдена.")
            now = self.clock()
            transition = PlanHabitTransition(uow.habits).execute(
                record, payload.status, payload.expected_revision, payload.effective_day, now,
            )
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized, key, transition.revision, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


class ScheduledHabitLifecycle(BaseModel):
    day: date
    status: HabitLifecycleStatus


class HabitLifecycleEntry(BaseModel):
    habit_id: str
    status: HabitLifecycleStatus | None
    archived_since: date | None
    today_status: HabitLifecycleStatus
    revision: int
    scheduled: ScheduledHabitLifecycle | None


class HabitLifecycles(BaseModel):
    day: date
    today: date
    next_effective_day: date
    habits: list[HabitLifecycleEntry]


def archive_start_at(history: list[HabitTransition], day: date) -> date | None:
    # History is sorted by day and revision. A superseded plan on the same
    # day never affected a calendar day and cannot interrupt the archive.
    effective = {row.effective_day: row.status for row in history if row.effective_day <= day}
    start = None
    for effective_day, status in effective.items():
        if status != HabitLifecycleStatus.ARCHIVED:
            start = None
        elif start is None:
            start = effective_day
    return start


@dataclass
class ListHabitLifecycles:
    uow: HabitUowFactory
    clock: Callable[[], int]

    def execute(self, day: date | None) -> HabitLifecycles:
        today = moscow_day(self.clock())
        selected = day if day is not None else today
        with self.uow() as uow:
            habits = uow.habits.all()
            histories = lifecycle_history(uow.habits.transitions())
        result: list[HabitLifecycleEntry] = []
        for habit in habits:
            history = histories.get(habit.id, [])
            latest = history[-1] if history else None
            status = lifecycle_at(history, selected) if selected >= moscow_day(habit.created_at) else None
            result.append(HabitLifecycleEntry(
                habit_id=habit.id, status=status,
                archived_since=(archive_start_at(history, selected) if status == HabitLifecycleStatus.ARCHIVED else None),
                today_status=lifecycle_at(history, today),
                revision=latest.revision if latest is not None else 0,
                scheduled=(ScheduledHabitLifecycle(day=latest.effective_day, status=latest.status)
                           if latest is not None and latest.effective_day > today else None),
            ))
        return HabitLifecycles(day=selected, today=today, next_effective_day=today + timedelta(days=1), habits=result)
