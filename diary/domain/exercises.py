from enum import StrEnum
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints


class ExerciseKind(StrEnum):
    REPETITIONS = "repetitions"
    TIME = "time"
    CHECK = "check"


class ExerciseDefinition(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    kind: ExerciseKind


class ExerciseRecord(ExerciseDefinition):
    id: str
    created_at: int
    revision: int = Field(default=1, ge=1)
