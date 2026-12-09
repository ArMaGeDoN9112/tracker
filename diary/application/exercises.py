from dataclasses import dataclass
from typing import Callable, ContextManager, Protocol
from uuid import UUID

from pydantic import Field

from diary.application.errors import NotFound, RevisionConflict
from diary.application.operations import (
    OperationAction, OperationInput, ReceiptResult, ReceiptStore, RevisionInput, replay_receipt, save_receipt,
)
from diary.domain.exercises import ExerciseDefinition, ExerciseKind, ExerciseName, ExerciseRecord


class ExerciseInput(ExerciseDefinition, OperationInput):
    kind: ExerciseKind = Field(strict=False)


class ExerciseRenameInput(RevisionInput):
    name: ExerciseName


class ExerciseStore(Protocol):
    def all(self) -> list[ExerciseRecord]: ...
    def add(self, exercise: ExerciseRecord) -> None: ...
    def get(self, identifier: str) -> ExerciseRecord | None: ...
    def update_name(self, record: ExerciseRecord) -> None: ...


class ExerciseUow(Protocol):
    exercises: ExerciseStore
    receipts: ReceiptStore

    def commit(self) -> None: ...


ExerciseUowFactory = Callable[[], ContextManager[ExerciseUow]]


@dataclass
class ListExercises:
    uow: ExerciseUowFactory

    def execute(self) -> list[ExerciseRecord]:
        with self.uow() as uow:
            return uow.exercises.all()


@dataclass
class CreateExercise:
    uow: ExerciseUowFactory
    clock: Callable[[], int]
    new_id: Callable[[], str]

    def execute(self, payload: ExerciseInput) -> ReceiptResult:
        action = OperationAction.CREATE_EXERCISE
        normalized = payload.model_dump(mode="json", exclude={"operation_id"})
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            now = self.clock()
            exercise = ExerciseRecord(id=self.new_id(), name=payload.name, kind=payload.kind, created_at=now)
            uow.exercises.add(exercise)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized,
                                   exercise.id, exercise.revision, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


@dataclass
class RenameExercise:
    uow: ExerciseUowFactory
    clock: Callable[[], int]

    def execute(self, exercise_id: UUID, payload: ExerciseRenameInput) -> ReceiptResult:
        identifier = str(exercise_id)
        action = OperationAction.RENAME_EXERCISE
        normalized: dict[str, object] = {
            "exercise_id": identifier, **payload.model_dump(mode="json", exclude={"operation_id"}),
        }
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            record = uow.exercises.get(identifier)
            if record is None:
                raise NotFound("Упражнение не найдено.")
            if record.revision != payload.expected_revision:
                raise RevisionConflict("Карточка упражнения уже изменилась. Обновите список и попробуйте ещё раз.")
            revised = record.model_copy(update={"name": payload.name, "revision": record.revision + 1})
            uow.exercises.update_name(revised)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized,
                                   revised.id, revised.revision, self.clock())
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)
