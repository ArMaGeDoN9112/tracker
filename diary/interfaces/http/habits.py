from dataclasses import dataclass
from datetime import date
from typing import Annotated, Callable
from uuid import UUID

from fastapi import FastAPI, Query
from pydantic import BaseModel

from diary.application.habit_lifecycle import HabitLifecycles, HabitTransitionInput, ListHabitLifecycles, ScheduleHabitLifecycle
from diary.application.habits import (
    AddHabitQuantity, ClearedMarkRevision, CreateHabit, DeleteHabitQuantity, EditHabitMetadata, EditHabitQuantity, EditHabitQuantityInput,
    GetHabitSummary, HabitDayMark, HabitInput, HabitMarkInput, HabitMarkSource, HabitMetadataInput, HabitQuantityInput, HabitSummary, ListHabitMarks,
    ListHabitQuantities, ListHabits, MarkDay, SetHabitMark,
)
from diary.application.operations import RevisionInput
from diary.domain.habits import HabitDefinition, HabitMark, HabitMarkStatus, HabitQuantity, HabitRecord, HabitUnit
from diary.domain.precision import rate_string
from diary.interfaces.http.outputs import ReceiptOutput, receipt_output, timestamp


class HabitOutput(HabitDefinition):
    id: str
    created_at: str


class HabitCatalogOutput(HabitOutput):
    revision: int


def habit_output(record: HabitRecord) -> HabitOutput:
    return HabitOutput(**record.model_dump(exclude={"created_at", "revision"}), created_at=timestamp(record.created_at))


class HabitMarkOutput(BaseModel):
    id: str
    habit_id: str
    day: date
    status: HabitMarkStatus
    revision: int
    updated_at: str


class HabitDayMarkOutput(HabitMarkOutput):
    source: HabitMarkSource
    completion_id: str | None


class HabitMarksDayOutput(BaseModel):
    day: date
    marks: list[HabitDayMarkOutput]
    cleared_marks: list[ClearedMarkRevision]


def habit_mark_output(record: HabitMark) -> HabitMarkOutput:
    return HabitMarkOutput(**record.model_dump(exclude={"updated_at", "cleared"}), updated_at=timestamp(record.updated_at))


def habit_day_mark_output(row: HabitDayMark) -> HabitDayMarkOutput:
    return HabitDayMarkOutput(
        **habit_mark_output(row.mark).model_dump(), source=row.source, completion_id=row.completion_id,
    )


class HabitQuantityTotalOutput(BaseModel):
    habit_id: str
    unit: HabitUnit
    amount: str


class HabitQuantityFactsOutput(HabitQuantityTotalOutput):
    id: str
    day: date
    created_at: str


class HabitQuantityOutput(HabitQuantityFactsOutput):
    revision: int


class HabitQuantitiesDayOutput(BaseModel):
    day: date
    quantities: list[HabitQuantityOutput]
    totals: list[HabitQuantityTotalOutput]


def habit_quantity_output(record: HabitQuantity) -> HabitQuantityOutput:
    return HabitQuantityOutput(
        id=record.id, habit_id=record.habit_id, day=record.day, unit=record.unit,
        amount=rate_string(record.amount), created_at=timestamp(record.created_at), revision=record.revision,
    )


@dataclass
class HabitUseCases:
    create: CreateHabit
    edit_metadata: EditHabitMetadata
    habits: ListHabits
    marks: ListHabitMarks
    set_mark: SetHabitMark
    quantities: ListHabitQuantities
    add_quantity: AddHabitQuantity
    edit_quantity: EditHabitQuantity
    delete_quantity: DeleteHabitQuantity
    summary: GetHabitSummary
    lifecycles: ListHabitLifecycles
    schedule_lifecycle: ScheduleHabitLifecycle


def register_habits(app: FastAPI, use_cases: HabitUseCases, clock: Callable[[], int]) -> None:
    @app.get("/api/habits", response_model=list[HabitCatalogOutput])
    def read_habits() -> list[HabitCatalogOutput]:
        return [HabitCatalogOutput(**habit_output(record).model_dump(), revision=record.revision)
                for record in use_cases.habits.execute()]

    @app.post("/api/habits", response_model=ReceiptOutput)
    def create_habit(payload: HabitInput) -> ReceiptOutput:
        result = use_cases.create.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.put("/api/habits/{habit_id}/metadata", response_model=ReceiptOutput)
    def edit_metadata(habit_id: UUID, payload: HabitMetadataInput) -> ReceiptOutput:
        result = use_cases.edit_metadata.execute(habit_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.get("/api/habits/marks", response_model=HabitMarksDayOutput)
    def read_marks(day: Annotated[MarkDay | None, Query()] = None) -> HabitMarksDayOutput:
        result = use_cases.marks.execute(day)
        return HabitMarksDayOutput(
            day=result.day, marks=[habit_day_mark_output(mark) for mark in result.marks], cleared_marks=result.cleared_marks,
        )

    @app.post("/api/habits/{habit_id}/marks", response_model=ReceiptOutput)
    def set_mark(habit_id: UUID, payload: HabitMarkInput) -> ReceiptOutput:
        result = use_cases.set_mark.execute(habit_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.get("/api/habits/quantities", response_model=HabitQuantitiesDayOutput)
    def read_quantities(day: Annotated[MarkDay | None, Query()] = None) -> HabitQuantitiesDayOutput:
        result = use_cases.quantities.execute(day)
        return HabitQuantitiesDayOutput(
            day=result.day,
            quantities=[habit_quantity_output(item) for item in result.quantities],
            totals=[HabitQuantityTotalOutput(habit_id=item.habit_id, unit=item.unit, amount=rate_string(item.amount))
                    for item in result.totals],
        )

    @app.post("/api/habits/{habit_id}/quantities", response_model=ReceiptOutput)
    def add_quantity(habit_id: UUID, payload: HabitQuantityInput) -> ReceiptOutput:
        result = use_cases.add_quantity.execute(habit_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.put("/api/habits/{habit_id}/quantities/{quantity_id}", response_model=ReceiptOutput)
    def edit_quantity(habit_id: UUID, quantity_id: UUID, payload: EditHabitQuantityInput) -> ReceiptOutput:
        result = use_cases.edit_quantity.execute(habit_id, quantity_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.post("/api/habits/{habit_id}/quantities/{quantity_id}/delete", response_model=ReceiptOutput)
    def delete_quantity(habit_id: UUID, quantity_id: UUID, payload: RevisionInput) -> ReceiptOutput:
        result = use_cases.delete_quantity.execute(habit_id, quantity_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.get("/api/habits/summary", response_model=HabitSummary)
    def read_summary(
        days: Annotated[int, Query(ge=1, le=31)] = 7,
        end: Annotated[MarkDay | None, Query()] = None,
    ) -> HabitSummary:
        return use_cases.summary.execute(days, end)

    @app.get("/api/habits/lifecycle", response_model=HabitLifecycles)
    def read_lifecycle(day: Annotated[MarkDay | None, Query()] = None) -> HabitLifecycles:
        return use_cases.lifecycles.execute(day)

    @app.put("/api/habits/{habit_id}/lifecycle", response_model=ReceiptOutput)
    def schedule_lifecycle(habit_id: UUID, payload: HabitTransitionInput) -> ReceiptOutput:
        result = use_cases.schedule_lifecycle.execute(habit_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())
