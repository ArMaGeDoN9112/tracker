from datetime import UTC, date, datetime
from uuid import uuid4

import pytest

from diary.application.errors import RevisionConflict
from diary.application.habit_lifecycle import PlanHabitTransition, ReadHabitLifecycle
from diary.application.habits import InvalidHabitValue
from diary.domain.habits import HabitKind, HabitLifecycleStatus, HabitMark, HabitMarkStatus, HabitRecord
from diary.domain.time import milliseconds
from diary.infrastructure.database import database_engine, migrate
from diary.infrastructure.habits import SqliteHabits


def test_persisted_lifecycle_uses_moscow_days_and_preserves_recorded_history(tmp_path):
    path = tmp_path / "synthetic.sqlite3"
    migrate(path)
    engine = database_engine(path)
    before_midnight = milliseconds(datetime(2026, 12, 6, 20, 59, 59, tzinfo=UTC))
    before = date(2026, 12, 6)
    tomorrow = date(2026, 12, 7)
    later = date(2026, 12, 8)
    habit = HabitRecord(id=str(uuid4()), name="Тестовая привычка", kind=HabitKind.CHECK, created_at=before_midnight)
    other = HabitRecord(id=str(uuid4()), name="Другая привычка", kind=HabitKind.CHECK, created_at=before_midnight)
    mark = HabitMark(id=str(uuid4()), habit_id=habit.id, day=before, status=HabitMarkStatus.DONE,
                     revision=1, updated_at=before_midnight)
    try:
        with engine.begin() as connection:
            store = SqliteHabits(connection)
            store.add(habit)
            store.add(other)
            store.save_mark(mark)
            change = PlanHabitTransition(store)
            read = ReadHabitLifecycle(store)
            assert read.execute(habit, date(2026, 12, 5)) is None
            assert read.execute(habit, before) == HabitLifecycleStatus.ACTIVE
            with pytest.raises(InvalidHabitValue):
                change.execute(habit, HabitLifecycleStatus.PAUSED, 0, before, before_midnight)
            assert change.execute(habit, HabitLifecycleStatus.PAUSED, 0, tomorrow, before_midnight).revision == 1
            assert read.execute(habit, before) == HabitLifecycleStatus.ACTIVE
            assert read.execute(habit, tomorrow) == HabitLifecycleStatus.PAUSED
            with pytest.raises(RevisionConflict):
                change.execute(habit, HabitLifecycleStatus.ARCHIVED, 0, tomorrow, before_midnight)
            # Changing tomorrow's plan today does not create an effective pause interval.
            assert change.execute(habit, HabitLifecycleStatus.ARCHIVED, 1, tomorrow, before_midnight).revision == 2
            assert read.execute(habit, tomorrow) == HabitLifecycleStatus.ARCHIVED
            with pytest.raises(InvalidHabitValue):
                change.execute(habit, HabitLifecycleStatus.ARCHIVED, 2, tomorrow, before_midnight)
            # A request prepared before midnight must not silently shift its effective date.
            with pytest.raises(InvalidHabitValue):
                change.execute(habit, HabitLifecycleStatus.ACTIVE, 2, tomorrow, before_midnight + 1000)
            assert change.execute(habit, HabitLifecycleStatus.ACTIVE, 2, later, before_midnight + 1000).revision == 3
            assert change.execute(other, HabitLifecycleStatus.PAUSED, 0, later, before_midnight + 1000).revision == 1
        with engine.connect() as connection:
            store = SqliteHabits(connection)
            read = ReadHabitLifecycle(store)
            assert read.execute(habit, before) == HabitLifecycleStatus.ACTIVE
            assert read.execute(habit, tomorrow) == HabitLifecycleStatus.ARCHIVED
            assert read.execute(habit, later) == HabitLifecycleStatus.ACTIVE
            assert read.execute(other, tomorrow) == HabitLifecycleStatus.ACTIVE
            assert read.execute(other, later) == HabitLifecycleStatus.PAUSED
            assert store.mark(habit.id, before) == mark
            assert store.latest_transition(habit.id, tomorrow).revision == 2
    finally:
        engine.dispose()
