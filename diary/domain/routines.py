from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from diary.domain.exercises import ExerciseKind, ExerciseName


class RoutineItem(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    exercise_id: str = Field(json_schema_extra={"format": "uuid"})
    planned_count: int | None = Field(default=None, ge=1, le=1_000_000)

    @field_validator("exercise_id")
    @classmethod
    def normalize_id(cls, value: str) -> str:
        return str(UUID(value))


class RoutineDefinition(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    items: list[RoutineItem] = Field(min_length=1, max_length=100)


class RoutineRecord(RoutineDefinition):
    id: str
    created_at: int
    revision: int = Field(default=1, ge=1)


class RoutineSnapshotItem(RoutineItem):
    model_config = ConfigDict(frozen=True)
    name: ExerciseName
    kind: ExerciseKind


class RoutineSnapshot(BaseModel):
    """Value copy of the definition, independent of later catalog edits."""

    model_config = ConfigDict(frozen=True)
    routine_id: str
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    items: tuple[RoutineSnapshotItem, ...] = Field(min_length=1, max_length=100)
