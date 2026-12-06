from dataclasses import dataclass
from datetime import date, timedelta
from typing import Protocol

from diary.application.errors import RevisionConflict
from diary.application.habits import InvalidHabitValue, moscow_day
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
