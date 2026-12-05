from dataclasses import dataclass
from typing import Callable, ContextManager, Protocol

from pydantic import Field

from diary.application.operations import (
    OperationAction, OperationInput, ReceiptResult, ReceiptStore, replay_receipt, save_receipt,
)
from diary.domain.habits import HabitDefinition, HabitKind, HabitRecord


class HabitInput(HabitDefinition, OperationInput):
    kind: HabitKind = Field(strict=False)


class HabitStore(Protocol):
    def all(self) -> list[HabitRecord]: ...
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
