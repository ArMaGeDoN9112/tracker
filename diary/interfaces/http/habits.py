from typing import Callable

from fastapi import FastAPI

from diary.application.habits import CreateHabit, HabitInput, ListHabits
from diary.domain.habits import HabitDefinition, HabitRecord
from diary.interfaces.http.outputs import ReceiptOutput, receipt_output, timestamp


class HabitOutput(HabitDefinition):
    id: str
    created_at: str


def habit_output(record: HabitRecord) -> HabitOutput:
    return HabitOutput(**record.model_dump(exclude={"created_at"}), created_at=timestamp(record.created_at))


def register_habits(app: FastAPI, create: CreateHabit, list_habits: ListHabits, clock: Callable[[], int]) -> None:
    @app.get("/api/habits", response_model=list[HabitOutput])
    def read_habits() -> list[HabitOutput]:
        return [habit_output(record) for record in list_habits.execute()]

    @app.post("/api/habits", response_model=ReceiptOutput)
    def create_habit(payload: HabitInput) -> ReceiptOutput:
        result = create.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())
