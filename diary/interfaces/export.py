from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from diary.application.export import ExportData
from diary.application.basal import IntervalInput
from diary.interfaces.http.basal import ScheduleOutput, temporary_output
from diary.domain.entries import Reason
from diary.domain.habits import HabitLifecycleStatus
from diary.domain.precision import rate_string
from diary.domain.routines import RoutineDuration, RoutineSnapshot
from diary.interfaces.http.entries import entry_output
from diary.interfaces.http.outputs import timestamp
from diary.interfaces.http.meals import MealLineOutput, MealOutput, meal_output
from diary.interfaces.http.products import ProductOutput, product_output
from diary.application.water import WaterSettingsInput, WaterSettingsOutput
from diary.interfaces.http.reading import ReadingEntryFacts, reading_entry_output
from diary.interfaces.http.books import BookOutput, book_output
from diary.interfaces.http.exercises import ExerciseOutput, exercise_output
from diary.interfaces.http.routines import RoutineOutput, routine_output
from diary.interfaces.http.habits import (
    HabitMarkOutput, HabitOutput, HabitQuantityFactsOutput, habit_mark_output, habit_output, habit_quantity_output,
)
from diary.interfaces.http.water import WaterOutput, water_output


Timestamp = Annotated[str, Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$", json_schema_extra={"format": "date-time"})]
Identifier = Annotated[str, Field(pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")]
NutritionValue = Annotated[str, Field(pattern=r"^[0-9]+\.[0-9]{2}$")]


class ExportWaterSettings(WaterSettingsOutput):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=1)

    @field_validator("volumes_ml")
    @classmethod
    def unique_volumes(cls, value: list[int]) -> list[int]:
        return WaterSettingsInput.unique_volumes(value)


class ExportAccount(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: int
    login: str
    created_at: Timestamp


class ExportSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    timezone: Literal["Europe/Moscow"] = "Europe/Moscow"
    theme: Literal["dark"] = "dark"
    water: ExportWaterSettings


class ExportUnits(BaseModel):
    model_config = ConfigDict(extra="forbid")
    timestamps: Literal["RFC 3339 UTC, milliseconds"] = "RFC 3339 UTC, milliseconds"
    glucose: Literal["mmol/L"] = "mmol/L"
    bolus: Literal["U"] = "U"
    rate: Literal["U/h"] = "U/h"
    duration_minutes: Literal["minute"] = "minute"
    percent: Literal["percent"] = "percent"
    minute: Literal["minute of Moscow day"] = "minute of Moscow day"
    food_quantity: Literal["g or ml; see unit"] = "g or ml; see unit"
    nutrients: Literal["g per basis_quantity"] = "g per basis_quantity"
    calories: Literal["kcal per basis_quantity"] = "kcal per basis_quantity"
    water: Literal["integer ml"] = "integer ml"


class ExportProduct(ProductOutput):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    name: str = Field(min_length=1, max_length=200)
    protein: NutritionValue | None
    fat: NutritionValue | None
    carbohydrate: NutritionValue | None
    calories: NutritionValue | None
    revision: int = Field(ge=1)
    created_at: Timestamp
    updated_at: Timestamp


class ExportMeal(MealOutput):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    occurred_at: Timestamp
    revision: int = Field(ge=1)
    created_at: Timestamp
    updated_at: Timestamp
    deleted_at: Timestamp | None
    lines: list[MealLineOutput] = Field(min_length=1)


class ExportWater(WaterOutput):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    occurred_at: Timestamp
    revision: int = Field(ge=1)
    created_at: Timestamp
    updated_at: Timestamp
    deleted_at: Timestamp | None


class ExportBook(BookOutput):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    created_at: Timestamp


class ExportWalkMark(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    day: date
    updated_at: Timestamp


class ExportReadingSkip(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    day: date
    updated_at: Timestamp


class ExportReadingEntry(ReadingEntryFacts):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    book_id: Identifier
    created_at: Timestamp
    deleted_at: Timestamp | None


class ExportHabit(HabitOutput):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    created_at: Timestamp


class ExportHabitMark(HabitMarkOutput):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    habit_id: Identifier
    revision: int = Field(ge=1)
    updated_at: Timestamp


class ExportHabitTransition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    habit_id: Identifier
    effective_day: date
    status: HabitLifecycleStatus
    revision: int = Field(ge=1)
    created_at: Timestamp


class ExportHabitQuantity(HabitQuantityFactsOutput):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    habit_id: Identifier
    amount: NutritionValue
    created_at: Timestamp
    deleted_at: Timestamp | None


class ExportEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    occurred_at: Timestamp
    glucose: str | None = Field(pattern=r"^[0-9]+\.[0-9]$")
    bolus: str = Field(pattern=r"^[0-9]+\.[0-9]$")
    reason: Reason | None
    comment: str
    created_at: Timestamp
    updated_at: Timestamp
    revision: int
    deleted_at: Timestamp | None


class ExportTemporary(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    starts_at: Timestamp
    ends_at: Timestamp
    effective_ends_at: Timestamp | None
    duration_minutes: int
    percent: int
    created_at: Timestamp
    updated_at: Timestamp
    revision: int
    deleted_at: Timestamp | None


class ExportExercise(ExerciseOutput):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    created_at: Timestamp
    revision: int = Field(ge=1)


class ExportRoutine(RoutineOutput):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    created_at: Timestamp
    revision: int = Field(ge=1)


class ExportRoutineCompletion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    day: date
    minutes: RoutineDuration | None
    habit_id: Identifier | None
    snapshot: RoutineSnapshot
    created_at: Timestamp


class FullExport(BaseModel):
    model_config = ConfigDict(extra="forbid")
    schema_version: Literal[19] = 19
    exported_at: Timestamp
    timezone: Literal["Europe/Moscow"] = "Europe/Moscow"
    units: ExportUnits = ExportUnits()
    settings: ExportSettings
    account: ExportAccount
    entries: list[ExportEntry]
    basal_schedules: list[ScheduleOutput]
    temporary_basals: list[ExportTemporary]
    products: list[ExportProduct]
    meals: list[ExportMeal]
    water: list[ExportWater]
    books: list[ExportBook]
    reading_entries: list[ExportReadingEntry]
    reading_skips: list[ExportReadingSkip]
    walk_marks: list[ExportWalkMark]
    exercises: list[ExportExercise]
    routines: list[ExportRoutine]
    routine_completions: list[ExportRoutineCompletion]
    habits: list[ExportHabit]
    habit_marks: list[ExportHabitMark]
    habit_transitions: list[ExportHabitTransition]
    habit_quantities: list[ExportHabitQuantity]


def full_export(data: ExportData) -> FullExport:
    versions = data.schedules
    return FullExport(
        exported_at=timestamp(data.exported_at),
        settings=ExportSettings(water=ExportWaterSettings.model_validate(data.settings.model_dump())),
        account=ExportAccount(id=data.account.id, login=data.account.login, created_at=timestamp(data.account.created_at)),
        products=[ExportProduct.model_validate(product_output(result).model_dump()) for result in data.products],
        meals=[ExportMeal.model_validate(meal_output(result.record, result.lines).model_dump()) for result in data.meals],
        reading_entries=[ExportReadingEntry.model_validate(
            reading_entry_output(entry).model_dump(exclude={"revision"}) | {
                "deleted_at": timestamp(entry.deleted_at) if entry.deleted_at is not None else None,
            }
        ) for entry in data.reading_entries],
        reading_skips=[ExportReadingSkip(id=skip.id, day=skip.day, updated_at=timestamp(skip.updated_at))
                       for skip in data.reading_skips],
        walk_marks=[ExportWalkMark(id=UUID(mark.id), day=mark.day, updated_at=timestamp(mark.updated_at))
                    for mark in data.walk_marks],
        exercises=[ExportExercise.model_validate(exercise_output(record).model_dump()) for record in data.exercises],
        routines=[ExportRoutine.model_validate(routine_output(record).model_dump()) for record in data.routines],
        routine_completions=[ExportRoutineCompletion(
            id=record.id, day=record.day, minutes=record.minutes, habit_id=record.habit_id,
            snapshot=record.snapshot, created_at=timestamp(record.created_at),
        ) for record in data.routine_completions],
        books=[ExportBook.model_validate(book_output(record).model_dump()) for record in data.books],
        habits=[ExportHabit.model_validate(habit_output(record).model_dump()) for record in data.habits],
        habit_transitions=[ExportHabitTransition(
            habit_id=row.habit_id, effective_day=row.effective_day, status=row.status,
            revision=row.revision, created_at=timestamp(row.created_at),
        ) for row in data.habit_transitions],
        habit_marks=[ExportHabitMark.model_validate(habit_mark_output(mark).model_dump()) for mark in data.habit_marks],
        habit_quantities=[ExportHabitQuantity.model_validate(
            habit_quantity_output(item).model_dump(exclude={"revision"}) | {
                "deleted_at": timestamp(item.deleted_at) if item.deleted_at is not None else None,
            }
        ) for item in data.habit_quantities],
        water=[ExportWater.model_validate(water_output(record).model_dump()) for record in data.water],
        entries=[ExportEntry(**entry_output(record, None).model_dump(exclude={"basal"})) for record in data.entries],
        basal_schedules=[ScheduleOutput(
            id=UUID(version.id), starts_at=timestamp(version.starts_at), created_at=timestamp(version.created_at),
            ends_at=timestamp(versions[index + 1].starts_at) if index + 1 < len(versions) else None,
            intervals=[IntervalInput(minute=interval.minute, rate=rate_string(interval.rate)) for interval in version.intervals],
        ) for index, version in enumerate(versions)],
        temporary_basals=[ExportTemporary(**(temporary_output(record).model_dump() | {
            "effective_ends_at": timestamp(record.effective_ends_at) if record.deleted_at is None else None,
        })) for record in data.temporary],
    )
