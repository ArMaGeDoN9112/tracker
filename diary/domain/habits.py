from datetime import date
from enum import StrEnum
from typing import Annotated, Self

from pydantic import BaseModel, Field, StringConstraints, model_validator


class HabitKind(StrEnum):
    CHECK = "check"
    QUANTITY = "quantity"


HabitName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
HabitUnit = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
HabitDescription = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]


class HabitMetadata(BaseModel):
    name: HabitName
    description: HabitDescription = ""


class HabitDefinition(HabitMetadata):
    kind: HabitKind
    unit: HabitUnit | None = None

    @model_validator(mode="after")
    def unit_matches_kind(self) -> Self:
        if (self.kind == HabitKind.QUANTITY) != (self.unit is not None):
            raise ValueError("Укажите единицу только для привычки с количеством.")
        return self


class HabitRecord(HabitDefinition):
    id: str
    created_at: int
    revision: int = Field(default=1, ge=1)


class HabitLifecycleStatus(StrEnum):
    ACTIVE = "active"
    PAUSED = "paused"
    ARCHIVED = "archived"


class HabitTransition(BaseModel):
    habit_id: str
    effective_day: date
    status: HabitLifecycleStatus
    revision: int = Field(ge=1)
    created_at: int


class HabitMarkStatus(StrEnum):
    DONE = "done"
    NOT_DONE = "not_done"


class HabitMark(BaseModel):
    id: str
    habit_id: str
    day: date
    status: HabitMarkStatus
    revision: int
    updated_at: int
    cleared: bool = False


class HabitQuantity(BaseModel):
    id: str
    habit_id: str
    day: date
    amount: Annotated[int, Field(gt=0, le=2147483647)]
    unit: HabitUnit
    created_at: int
    revision: int = Field(default=1, ge=1)
    deleted_at: int | None = None
