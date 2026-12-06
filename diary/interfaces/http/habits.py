from dataclasses import dataclass
from datetime import date
from typing import Annotated, Callable
from uuid import UUID

from fastapi import FastAPI, Query
from pydantic import BaseModel

from diary.application.habits import ClearedMarkRevision, CreateHabit, HabitInput, HabitMarkInput, ListHabits, ListHabitMarks, MarkDay, SetHabitMark
from diary.domain.habits import HabitDefinition, HabitMark, HabitMarkStatus, HabitRecord
from diary.interfaces.http.outputs import ReceiptOutput, receipt_output, timestamp


class HabitOutput(HabitDefinition):
    id: str
    created_at: str


def habit_output(record: HabitRecord) -> HabitOutput:
    return HabitOutput(**record.model_dump(exclude={"created_at"}), created_at=timestamp(record.created_at))


class HabitMarkOutput(BaseModel):
    id: str
    habit_id: str
    day: date
    status: HabitMarkStatus
    revision: int
    updated_at: str


class HabitMarksDayOutput(BaseModel):
    day: date
    marks: list[HabitMarkOutput]
    cleared_marks: list[ClearedMarkRevision]


def habit_mark_output(record: HabitMark) -> HabitMarkOutput:
    return HabitMarkOutput(**record.model_dump(exclude={"updated_at", "cleared"}), updated_at=timestamp(record.updated_at))


@dataclass
class HabitUseCases:
    create: CreateHabit
    habits: ListHabits
    marks: ListHabitMarks
    set_mark: SetHabitMark


def register_habits(app: FastAPI, use_cases: HabitUseCases, clock: Callable[[], int]) -> None:
    @app.get("/api/habits", response_model=list[HabitOutput])
    def read_habits() -> list[HabitOutput]:
        return [habit_output(record) for record in use_cases.habits.execute()]

    @app.post("/api/habits", response_model=ReceiptOutput)
    def create_habit(payload: HabitInput) -> ReceiptOutput:
        result = use_cases.create.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())


    @app.get("/api/habits/marks", response_model=HabitMarksDayOutput)
    def read_marks(day: Annotated[MarkDay | None, Query()] = None) -> HabitMarksDayOutput:
        result = use_cases.marks.execute(day)
        return HabitMarksDayOutput(
            day=result.day, marks=[habit_mark_output(mark) for mark in result.marks], cleared_marks=result.cleared_marks,
        )

    @app.post("/api/habits/{habit_id}/marks", response_model=ReceiptOutput)
    def set_mark(habit_id: UUID, payload: HabitMarkInput) -> ReceiptOutput:
        result = use_cases.set_mark.execute(habit_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())
