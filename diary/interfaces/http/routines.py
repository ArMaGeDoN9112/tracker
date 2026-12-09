from typing import Callable

from fastapi import FastAPI

from diary.application.routines import (
    CancelRoutineCompletion, CancelRoutineCompletionInput, CompleteRoutine, CreateRoutine, ListRoutines,
    RoutineCompletionInput, RoutineInput,
)
from diary.domain.routines import RoutineDefinition, RoutineRecord
from diary.interfaces.http.outputs import ReceiptOutput, receipt_output, timestamp


class RoutineOutput(RoutineDefinition):
    id: str
    created_at: str
    revision: int


def routine_output(record: RoutineRecord) -> RoutineOutput:
    return RoutineOutput(id=record.id, name=record.name, items=record.items,
                         created_at=timestamp(record.created_at), revision=record.revision)


def register_routines(
    app: FastAPI, create: CreateRoutine, list_routines: ListRoutines,
    complete: CompleteRoutine, cancel: CancelRoutineCompletion, clock: Callable[[], int],
) -> None:
    @app.get("/api/activity/routines", response_model=list[RoutineOutput])
    def read_routines() -> list[RoutineOutput]:
        return [routine_output(record) for record in list_routines.execute()]

    @app.post("/api/activity/routines", response_model=ReceiptOutput)
    def create_routine(payload: RoutineInput) -> ReceiptOutput:
        result = create.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())


    @app.post("/api/activity/routine-completions", response_model=ReceiptOutput)
    def complete_routine(payload: RoutineCompletionInput) -> ReceiptOutput:
        result = complete.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.post("/api/activity/routine-completions/cancel", response_model=ReceiptOutput)
    def cancel_routine_completion(payload: CancelRoutineCompletionInput) -> ReceiptOutput:
        result = cancel.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())
