from pathlib import Path
from collections.abc import Generator
from contextlib import contextmanager
from typing import TYPE_CHECKING
from uuid import uuid4

if TYPE_CHECKING:
    from diary.application.backup import RunBackup
    from diary.infrastructure.backup import FileBackupStorage
    from diary.interfaces.cli.admin import AdminUseCases

from fastapi import FastAPI
from sqlalchemy import Engine

from diary.application.water import (
    CreateWater, DeleteWater, EditWater, EditWaterSettings, GetWater,
    GetWaterSettings, RestoreWater, WaterOperations,
)
from diary.infrastructure.water import water_uow
from diary.interfaces.http.water import WaterUseCases, register_water
from diary.infrastructure.security import now_ms
from diary.infrastructure.database import database_engine as database_engine
from diary.infrastructure.access import check_access_database as check_access_database
from diary.application.basal import (
    BasalOperations, CreateSchedule, CreateTemporaryBasal, DeleteTemporaryBasal,
    EditTemporaryBasal, GetBasal, GetSchedules, GetTemporaryBasal, GetTemporaryBasals,
    RestoreTemporaryBasal,
)
from diary.application.entries import (
    CreateEntry, DeleteEntry, EditEntry, EntryOperations, GetDay, GetEntry,
    GetEntryForm, GetMoscowTime, RestoreEntry,
)
from diary.infrastructure.diary import diary_uow
from diary.interfaces.http.entries import EntryUseCases, register_entries
from diary.interfaces.http.basal import BasalUseCases, register_basal


def register_water_http(app: FastAPI, engine: Engine) -> None:
    operations = WaterOperations(lambda: water_uow(engine, write=True), lambda: now_ms(), lambda: str(uuid4()))
    cases = WaterUseCases(
        get=GetWater(lambda: water_uow(engine)), settings=GetWaterSettings(lambda: water_uow(engine)),
        create=CreateWater(operations), edit=EditWater(operations), delete=DeleteWater(operations),
        restore=RestoreWater(operations), edit_settings=EditWaterSettings(operations),
    )
    register_water(app, cases, lambda: now_ms())


def register_diary_http(app: FastAPI, engine: Engine) -> None:
    reads = lambda: diary_uow(engine)
    writes = lambda: diary_uow(engine, write=True)
    clock = lambda: now_ms()
    new_id = lambda: str(uuid4())
    entries = EntryOperations(writes, clock, new_id)
    basal = BasalOperations(writes, clock, new_id)
    register_entries(app, EntryUseCases(
        create=CreateEntry(entries), edit=EditEntry(entries), delete=DeleteEntry(entries),
        restore=RestoreEntry(entries), get=GetEntry(reads), day=GetDay(reads),
        form=GetEntryForm(reads, clock), moscow_time=GetMoscowTime(),
    ), clock)
    register_basal(app, BasalUseCases(
        schedules=GetSchedules(reads), basal=GetBasal(reads), temporary=GetTemporaryBasals(reads),
        get_temporary=GetTemporaryBasal(reads), create_schedule=CreateSchedule(basal),
        create_temporary=CreateTemporaryBasal(basal), edit_temporary=EditTemporaryBasal(basal),
        delete_temporary=DeleteTemporaryBasal(basal), restore_temporary=RestoreTemporaryBasal(basal),
    ), clock)


def register_nutrition_http(app: FastAPI, engine: Engine) -> None:
    from diary.application.products import CreateProduct, EditProduct, GetProduct, GetProducts, ProductOperations
    from diary.application.meals import (
        CreateMeal, DeleteMeal, EditMeal, GetMeal, MealOperations, PreviewMealProduct, RepeatMeal, RestoreMeal,
    )
    from diary.infrastructure.nutrition import nutrition_uow
    from diary.interfaces.http.products import ProductUseCases, register_products
    from diary.interfaces.http.meals import MealUseCases, register_meals

    reads = lambda: nutrition_uow(engine)
    writes = lambda: nutrition_uow(engine, write=True)
    clock = lambda: now_ms()
    new_id = lambda: str(uuid4())
    products = ProductOperations(writes, clock, new_id)
    meals = MealOperations(writes, clock, new_id)
    register_products(app, ProductUseCases(
        get=GetProduct(reads), list=GetProducts(reads), create=CreateProduct(products), edit=EditProduct(products),
    ), clock)
    register_meals(app, MealUseCases(
        get=GetMeal(reads), repeat=RepeatMeal(reads, clock, new_id), preview=PreviewMealProduct(),
        create=CreateMeal(meals), edit=EditMeal(meals), delete=DeleteMeal(meals), restore=RestoreMeal(meals),
    ), clock)


def register_reads_http(app: FastAPI, engine: Engine) -> None:
    from diary.application.reads import GetGlucoseSummary, GetNutritionDay, GetNutritionSummary
    from diary.infrastructure.reads import read_uow
    from diary.interfaces.http.reads import ReadUseCases, register_reads

    reads = lambda: read_uow(engine)
    clock = lambda: now_ms()
    register_reads(app, ReadUseCases(
        glucose=GetGlucoseSummary(reads, clock), nutrition=GetNutritionSummary(reads, clock),
        nutrition_day=GetNutritionDay(reads),
    ))


def register_habits_http(app: FastAPI, engine: Engine) -> None:
    from diary.application.habit_lifecycle import ListHabitLifecycles, ScheduleHabitLifecycle
    from diary.application.habits import AddHabitQuantity, CreateHabit, DeleteHabitQuantity, EditHabitMetadata, EditHabitQuantity, GetHabitSummary, ListHabits, ListHabitMarks, ListHabitQuantities, SetHabitMark
    from diary.infrastructure.habits import habit_uow
    from diary.interfaces.http.habits import HabitUseCases, register_habits

    read = lambda: habit_uow(engine)
    write = lambda: habit_uow(engine, write=True)
    new_id = lambda: str(uuid4())
    register_habits(app, HabitUseCases(
        create=CreateHabit(write, now_ms, new_id), habits=ListHabits(read),
        edit_metadata=EditHabitMetadata(write, now_ms),
        marks=ListHabitMarks(read, now_ms), set_mark=SetHabitMark(write, now_ms, new_id),
        quantities=ListHabitQuantities(read, now_ms), add_quantity=AddHabitQuantity(write, now_ms, new_id),
        edit_quantity=EditHabitQuantity(write, now_ms), delete_quantity=DeleteHabitQuantity(write, now_ms),
        summary=GetHabitSummary(read, now_ms),
        lifecycles=ListHabitLifecycles(read, now_ms), schedule_lifecycle=ScheduleHabitLifecycle(write, now_ms),
    ), now_ms)


def register_export_http(app: FastAPI, engine: Engine) -> None:
    from diary.application.export import ExportDiary
    from diary.infrastructure.export import export_uow
    from diary.interfaces.http.export import register_export

    clock = lambda: now_ms()
    register_export(app, ExportDiary(lambda: export_uow(engine), clock), clock)


def backup_storage(database: "Path") -> "FileBackupStorage":
    import os
    from diary.application.export import ExportData
    from diary.infrastructure.backup import FileBackupStorage
    from diary.interfaces.export import full_export

    def validate(data: ExportData) -> None:
        full_export(data)

    repository = os.environ.get("RESTIC_REPOSITORY", "")
    return FileBackupStorage(database, validate, repository.startswith(("s3:", "sftp:", "rest:", "rclone:", "azure:", "gs:", "b2:")))


def backup_runner(database: "Path") -> "RunBackup":
    import time
    from datetime import datetime, timezone
    from diary.application.backup import RunBackup

    return RunBackup(backup_storage(database), lambda: datetime.now(timezone.utc), time.monotonic)


def register_backup_status_http(app: FastAPI, database: "Path") -> None:
    from datetime import datetime, timezone
    from diary.application.backup import GetBackupStatus
    from diary.interfaces.http.backup import register_backup_status

    register_backup_status(app, GetBackupStatus(backup_storage(database), lambda: datetime.now(timezone.utc)))


def register_access_http(app: FastAPI, engine: Engine, origin: str, additional_origins: tuple[str, ...] = ()) -> None:
    from diary.application.access import CheckCsrf, GetCsrf, GetSession, Login, Logout
    from diary.infrastructure.access import access_uow
    from diary.infrastructure import security
    from diary.interfaces.http.access import AccessUseCases, register_access

    reads = lambda: access_uow(engine)
    writes = lambda: access_uow(engine, write=True)
    clock = lambda: security.now_ms()
    crypto = security.CryptographicSecurity()
    dummy_hash = crypto.hash_password(crypto.new_token())
    register_access(app, AccessUseCases(
        login=Login(writes, clock, crypto, dummy_hash), logout=Logout(writes, crypto),
        session=GetSession(reads, clock, crypto), csrf=GetCsrf(writes, clock, crypto),
        check_csrf=CheckCsrf(reads, clock, crypto),
    ), origin, additional_origins)


@contextmanager
def admin_use_cases(database: Path) -> Generator["AdminUseCases"]:
    from diary.application.admin import CreateAccount, MigrateDatabase, ResetPassword
    from diary.infrastructure.access import access_uow
    from diary.infrastructure.database import migrate
    from diary.infrastructure.security import CryptographicSecurity
    from diary.interfaces.cli.admin import AdminUseCases

    engine = database_engine(database)
    try:
        writes = lambda: access_uow(engine, write=True)
        security = CryptographicSecurity()
        yield AdminUseCases(
            create=CreateAccount(writes, lambda: now_ms(), security), reset=ResetPassword(writes, security),
            migrate=MigrateDatabase(lambda: migrate(database)),
        )
    finally:
        engine.dispose()


def register_books_http(app: FastAPI, engine: Engine) -> None:
    from diary.application.books import CreateBook, EditBookMetadata, ListBooks, SetBookStatus
    from diary.infrastructure.books import book_uow
    from diary.interfaces.http.books import register_books

    register_books(
        app, CreateBook(lambda: book_uow(engine, write=True), now_ms, lambda: str(uuid4())),
        ListBooks(lambda: book_uow(engine)), SetBookStatus(lambda: book_uow(engine, write=True), now_ms),
        EditBookMetadata(lambda: book_uow(engine, write=True), now_ms), now_ms,
    )


def register_activity_http(app: FastAPI, engine: Engine) -> None:
    from diary.application.activity import GetWalkDay, GetWalkSummary, SetWalkDay
    from diary.infrastructure.activity import walk_uow
    from diary.interfaces.http.activity import register_activity

    register_activity(
        app, GetWalkDay(lambda: walk_uow(engine), now_ms),
        SetWalkDay(lambda: walk_uow(engine, write=True), now_ms, lambda: str(uuid4())),
        GetWalkSummary(lambda: walk_uow(engine), now_ms), now_ms,
    )


def register_reading_http(app: FastAPI, engine: Engine) -> None:
    from diary.application.reading import (
        AddReadingEntry, DeleteReadingEntry, EditReadingEntry, GetReadingSummary,
        ListBookReadingStats, ListReadingDay, ListRecentBookReading, SetReadingSkip,
    )
    from diary.infrastructure.reading import reading_uow
    from diary.interfaces.http.reading import register_reading

    register_reading(
        app, AddReadingEntry(lambda: reading_uow(engine, write=True), now_ms, lambda: str(uuid4())),
        ListReadingDay(lambda: reading_uow(engine), now_ms),
        EditReadingEntry(lambda: reading_uow(engine, write=True), now_ms),
        DeleteReadingEntry(lambda: reading_uow(engine, write=True), now_ms),
        SetReadingSkip(lambda: reading_uow(engine, write=True), now_ms, lambda: str(uuid4())),
        GetReadingSummary(lambda: reading_uow(engine), now_ms),
        ListBookReadingStats(lambda: reading_uow(engine)), ListRecentBookReading(lambda: reading_uow(engine)), now_ms,
    )


def register_exercises_http(app: FastAPI, engine: Engine) -> None:
    from diary.application.exercises import CreateExercise, ListExercises, RenameExercise
    from diary.infrastructure.exercises import exercise_uow
    from diary.interfaces.http.exercises import register_exercises

    register_exercises(
        app, CreateExercise(lambda: exercise_uow(engine, write=True), now_ms, lambda: str(uuid4())),
        ListExercises(lambda: exercise_uow(engine)), RenameExercise(lambda: exercise_uow(engine, write=True), now_ms), now_ms,
    )


def register_routines_http(app: FastAPI, engine: Engine) -> None:
    from diary.application.routines import (
        CancelRoutineCompletion, CompleteRoutine, CreateRoutine, GetRoutineCompletionDay, GetRoutineCompletionHistory,
        GetRoutineCompletionSummary, ListRoutines, RenameRoutine, UpdateRoutineCompletionMinutes, UpdateRoutineItems,
    )
    from diary.infrastructure.routines import routine_uow
    from diary.interfaces.http.routines import register_routines

    def new_id() -> str:
        return str(uuid4())

    register_routines(
        app, CreateRoutine(lambda: routine_uow(engine, write=True), now_ms, new_id),
        ListRoutines(lambda: routine_uow(engine)),
        CompleteRoutine(lambda: routine_uow(engine, write=True), now_ms, new_id),
        CancelRoutineCompletion(lambda: routine_uow(engine, write=True), now_ms),
        GetRoutineCompletionSummary(lambda: routine_uow(engine), now_ms),
        RenameRoutine(lambda: routine_uow(engine, write=True), now_ms),
        UpdateRoutineItems(lambda: routine_uow(engine, write=True), now_ms),
        GetRoutineCompletionDay(lambda: routine_uow(engine)),
        GetRoutineCompletionHistory(lambda: routine_uow(engine), now_ms),
        UpdateRoutineCompletionMinutes(lambda: routine_uow(engine, write=True), now_ms), now_ms,
    )
