from dataclasses import dataclass
from typing import Callable, ContextManager, Protocol

from diary.application.errors import ApplicationError, NotFound
from diary.application.operations import (
    OperationAction, OperationInput, ReceiptResult, ReceiptStore, replay_receipt, save_receipt,
)
from diary.domain.exercises import ExerciseKind
from diary.domain.routines import RoutineDefinition, RoutineRecord, RoutineSnapshot


class RoutineInput(RoutineDefinition, OperationInput):
    pass


class RoutineStore(Protocol):
    def all(self) -> list[RoutineRecord]: ...
    def snapshot(self, routine_id: str) -> RoutineSnapshot | None: ...
    def add(self, routine: RoutineRecord) -> None: ...
    def exercise_kinds(self, ids: set[str]) -> dict[str, ExerciseKind]: ...


class RoutineUow(Protocol):
    routines: RoutineStore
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
            kinds = uow.routines.exercise_kinds({item.exercise_id for item in payload.items})
            for item in payload.items:
                kind = kinds.get(item.exercise_id)
                if kind is None:
                    raise NotFound("Упражнение не найдено.")
                if kind == ExerciseKind.CHECK and item.planned_count is not None:
                    raise InvalidRoutinePlan()
            now = self.clock()
            routine = RoutineRecord(id=self.new_id(), name=payload.name, items=payload.items, created_at=now)
            uow.routines.add(routine)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized,
                                   routine.id, routine.revision, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


class InvalidRoutinePlan(ApplicationError):
    code = "validation"
    field = "planned_count"

    def __init__(self) -> None:
        super().__init__("Для упражнения с отметкой плановое количество не задаётся.")
