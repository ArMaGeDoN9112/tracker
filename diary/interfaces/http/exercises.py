from typing import Callable
from uuid import UUID

from fastapi import FastAPI

from diary.application.exercises import CreateExercise, ExerciseInput, ExerciseRenameInput, ListExercises, RenameExercise
from diary.domain.exercises import ExerciseDefinition, ExerciseRecord
from diary.interfaces.http.outputs import ReceiptOutput, receipt_output, timestamp


class ExerciseOutput(ExerciseDefinition):
    id: str
    created_at: str
    revision: int


def exercise_output(exercise: ExerciseRecord) -> ExerciseOutput:
    return ExerciseOutput(
        id=exercise.id, name=exercise.name, kind=exercise.kind,
        created_at=timestamp(exercise.created_at), revision=exercise.revision,
    )


def register_exercises(
    app: FastAPI, create: CreateExercise, list_exercises: ListExercises, rename: RenameExercise,
    clock: Callable[[], int],
) -> None:
    @app.get("/api/activity/exercises", response_model=list[ExerciseOutput])
    def read_exercises() -> list[ExerciseOutput]:
        return [exercise_output(exercise) for exercise in list_exercises.execute()]

    @app.post("/api/activity/exercises", response_model=ReceiptOutput)
    def create_exercise(payload: ExerciseInput) -> ReceiptOutput:
        result = create.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.put("/api/activity/exercises/{exercise_id}/name", response_model=ReceiptOutput)
    def rename_exercise(exercise_id: UUID, payload: ExerciseRenameInput) -> ReceiptOutput:
        result = rename.execute(exercise_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())
