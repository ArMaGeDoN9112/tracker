from datetime import date
from typing import Annotated, Callable
from uuid import UUID

from fastapi import FastAPI, Query
from pydantic import BaseModel

from diary.application.habits import MarkDay
from diary.application.routines import (
    CancelRoutineCompletion, CancelRoutineCompletionInput, CompleteRoutine, CreateRoutine,
    GetRoutineCompletionDay, GetRoutineCompletionHistory, GetRoutineCompletionSummary, ListRoutines, RenameRoutine,
    RoutineCompletionHistory, RoutineCompletionInput, RoutineCompletionMinutesInput, RoutineCompletionSummary,
    RoutineInput, RoutineItemsInput, RoutineRenameInput,
    UpdateRoutineCompletionMinutes, UpdateRoutineItems,
)
from diary.domain.routines import RoutineDefinition, RoutineDuration, RoutineRecord, RoutineSnapshot
from diary.interfaces.http.outputs import ReceiptOutput, receipt_output, timestamp


class RoutineOutput(RoutineDefinition):
    id: str
    created_at: str
    revision: int


class RoutineCompletionOutput(BaseModel):
    id: str
    minutes: RoutineDuration | None
    habit_id: str | None
    snapshot: RoutineSnapshot
    created_at: str
    revision: int


class RoutineCompletionDayOutput(BaseModel):
    day: date
    routine_id: UUID
    completion: RoutineCompletionOutput | None


def routine_output(record: RoutineRecord) -> RoutineOutput:
    return RoutineOutput(id=record.id, name=record.name, items=record.items,
                         created_at=timestamp(record.created_at), revision=record.revision)


def register_routines(
    app: FastAPI, create: CreateRoutine, list_routines: ListRoutines,
    complete: CompleteRoutine, cancel: CancelRoutineCompletion, summary: GetRoutineCompletionSummary,
    rename: RenameRoutine, update_items: UpdateRoutineItems, completion_day: GetRoutineCompletionDay,
    history: GetRoutineCompletionHistory, update_minutes: UpdateRoutineCompletionMinutes, clock: Callable[[], int],
) -> None:
    @app.get("/api/activity/routines", response_model=list[RoutineOutput])
    def read_routines() -> list[RoutineOutput]:
        return [routine_output(record) for record in list_routines.execute()]

    @app.post("/api/activity/routines", response_model=ReceiptOutput)
    def create_routine(payload: RoutineInput) -> ReceiptOutput:
        result = create.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())


    @app.put("/api/activity/routines/{routine_id}/name", response_model=ReceiptOutput)
    def rename_routine(routine_id: UUID, payload: RoutineRenameInput) -> ReceiptOutput:
        result = rename.execute(routine_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.put("/api/activity/routines/{routine_id}/items", response_model=ReceiptOutput)
    def replace_routine_items(routine_id: UUID, payload: RoutineItemsInput) -> ReceiptOutput:
        result = update_items.execute(routine_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())


    @app.get("/api/activity/routines/{routine_id}/completion", response_model=RoutineCompletionDayOutput)
    def get_completion_for_day(routine_id: UUID, day: Annotated[MarkDay, Query()]) -> RoutineCompletionDayOutput:
        record = completion_day.execute(routine_id, day)
        completion = RoutineCompletionOutput(
            id=record.id, minutes=record.minutes, habit_id=record.habit_id, snapshot=record.snapshot,
            created_at=timestamp(record.created_at), revision=record.revision,
        ) if record is not None else None
        return RoutineCompletionDayOutput(day=day, routine_id=routine_id, completion=completion)

    @app.get("/api/activity/routines/{routine_id}/completions", response_model=RoutineCompletionHistory)
    def get_completion_history(
        routine_id: UUID, days: Annotated[int, Query(ge=1, le=31)] = 7,
        end: Annotated[MarkDay | None, Query()] = None,
    ) -> RoutineCompletionHistory:
        return history.execute(routine_id, days, end)

    @app.post("/api/activity/routine-completions", response_model=ReceiptOutput)
    def complete_routine(payload: RoutineCompletionInput) -> ReceiptOutput:
        result = complete.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.get("/api/activity/routine-completions/summary", response_model=RoutineCompletionSummary)
    def get_completion_summary(
        days: Annotated[int, Query(ge=1, le=31)] = 7,
        end: Annotated[MarkDay | None, Query()] = None,
    ) -> RoutineCompletionSummary:
        return summary.execute(days, end)

    @app.post("/api/activity/routine-completions/cancel", response_model=ReceiptOutput)
    def cancel_routine_completion(payload: CancelRoutineCompletionInput) -> ReceiptOutput:
        result = cancel.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.put("/api/activity/routine-completions/{completion_id}/minutes", response_model=ReceiptOutput)
    def replace_completion_minutes(completion_id: UUID, payload: RoutineCompletionMinutesInput) -> ReceiptOutput:
        result = update_minutes.execute(completion_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())
