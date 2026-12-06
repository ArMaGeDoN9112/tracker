from dataclasses import dataclass
from datetime import date
from typing import Callable, ContextManager, Protocol
from uuid import UUID

from pydantic import BaseModel, Field

from diary.application.errors import ApplicationError, NotFound, RevisionConflict
from diary.application.habits import HabitDayState, MarkDay, moscow_day
from diary.application.operations import (
    OperationAction, OperationInput, ReceiptResult, ReceiptStore, RevisionInput, replay_receipt, save_receipt,
)
from diary.domain.books import PageCount
from diary.domain.reading import ReadingEntry, ReadingSkip


class ReadingInput(OperationInput):
    day: MarkDay
    book_id: UUID = Field(strict=False)
    pages: PageCount


class EditReadingInput(RevisionInput):
    pages: PageCount


class ReadingSkipInput(OperationInput):
    day: MarkDay
    skipped: bool
    expected_revision: int = Field(ge=0, le=9223372036854775806)


class ReadingBookTotal(BaseModel):
    book_id: str
    pages: int


class ReadingDay(BaseModel):
    day: date
    entries: list[ReadingEntry]
    totals: list[ReadingBookTotal]
    total_pages: int
    status: HabitDayState
    skip_revision: int


class ReadingStore(Protocol):
    def book_exists(self, book_id: str) -> bool: ...
    def entries(self, day: date) -> list[ReadingEntry]: ...
    def add(self, entry: ReadingEntry) -> None: ...
    def get(self, entry_id: str) -> ReadingEntry | None: ...
    def update(self, entry: ReadingEntry) -> None: ...
    def has_entries(self, day: date) -> bool: ...
    def skip(self, day: date) -> ReadingSkip | None: ...
    def save_skip(self, skip: ReadingSkip) -> None: ...
    def clear_skip(self, day: date, now: int) -> None: ...


class ReadingUow(Protocol):
    reading: ReadingStore
    receipts: ReceiptStore

    def commit(self) -> None: ...


ReadingUowFactory = Callable[[], ContextManager[ReadingUow]]


class FutureReadingDay(ApplicationError):
    code = "validation"
    field = "day"

    def __init__(self) -> None:
        super().__init__("Нельзя записать чтение на будущий московский день.")


@dataclass
class ListReadingDay:
    uow: ReadingUowFactory
    clock: Callable[[], int]

    def execute(self, selected_day: date | None) -> ReadingDay:
        day = selected_day or moscow_day(self.clock())
        with self.uow() as uow:
            entries = uow.reading.entries(day)
            skip = uow.reading.skip(day)
        per_book: dict[str, int] = {}
        for entry in entries:
            per_book[entry.book_id] = per_book.get(entry.book_id, 0) + entry.pages
        return ReadingDay(
            day=day, entries=entries, total_pages=sum(per_book.values()),
            status=HabitDayState.DONE if entries else (
                HabitDayState.NOT_DONE if skip is not None and skip.active else HabitDayState.NO_RECORD
            ),
            skip_revision=skip.revision if skip is not None else 0,
            totals=[ReadingBookTotal(book_id=book_id, pages=per_book[book_id]) for book_id in sorted(per_book)],
        )


@dataclass
class AddReadingEntry:
    uow: ReadingUowFactory
    clock: Callable[[], int]
    new_id: Callable[[], str]

    def execute(self, payload: ReadingInput) -> ReceiptResult:
        action = OperationAction.ADD_READING_ENTRY
        normalized = payload.model_dump(mode="json", exclude={"operation_id"})
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            now = self.clock()
            if payload.day > moscow_day(now):
                raise FutureReadingDay()
            book_id = str(payload.book_id)
            if not uow.reading.book_exists(book_id):
                raise NotFound("Книга не найдена.")
            entry = ReadingEntry(id=self.new_id(), book_id=book_id, day=payload.day, pages=payload.pages, created_at=now)
            uow.reading.add(entry)
            uow.reading.clear_skip(payload.day, now)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized, entry.id, 1, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


@dataclass
class EditReadingEntry:
    uow: ReadingUowFactory
    clock: Callable[[], int]

    def execute(self, entry_id: UUID, payload: EditReadingInput) -> ReceiptResult:
        identifier = str(entry_id)
        action = OperationAction.EDIT_READING_ENTRY
        normalized = payload.model_dump(mode="json", exclude={"operation_id"}) | {"entry_id": identifier}
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            record = uow.reading.get(identifier)
            if record is None or record.deleted_at is not None:
                raise NotFound("Запись чтения не найдена.")
            if record.revision != payload.expected_revision:
                raise RevisionConflict("Запись уже изменилась. Откройте её снова и попробуйте ещё раз.")
            revised = record.model_copy(update={"pages": payload.pages, "revision": record.revision + 1})
            uow.reading.update(revised)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized, identifier,
                                   revised.revision, self.clock())
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


@dataclass
class DeleteReadingEntry:
    uow: ReadingUowFactory
    clock: Callable[[], int]

    def execute(self, entry_id: UUID, payload: RevisionInput) -> ReceiptResult:
        identifier = str(entry_id)
        action = OperationAction.DELETE_READING_ENTRY
        normalized = {"entry_id": identifier, "expected_revision": payload.expected_revision}
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            record = uow.reading.get(identifier)
            if record is None or record.deleted_at is not None:
                raise NotFound("Запись чтения не найдена.")
            if record.revision != payload.expected_revision:
                raise RevisionConflict("Запись уже изменилась. Откройте её снова и попробуйте ещё раз.")
            now = self.clock()
            removed = record.model_copy(update={"deleted_at": now, "revision": record.revision + 1})
            uow.reading.update(removed)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized, identifier,
                                   removed.revision, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


class InvalidReadingSkip(ApplicationError):
    code = "validation"
    field = "skipped"


@dataclass
class SetReadingSkip:
    uow: ReadingUowFactory
    clock: Callable[[], int]
    new_id: Callable[[], str]

    def execute(self, payload: ReadingSkipInput) -> ReceiptResult:
        action = OperationAction.SET_READING_SKIP
        normalized = payload.model_dump(mode="json", exclude={"operation_id"})
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            now = self.clock()
            if payload.day > moscow_day(now):
                raise FutureReadingDay()
            current = uow.reading.skip(payload.day)
            revision = current.revision if current is not None else 0
            if revision != payload.expected_revision:
                raise RevisionConflict("Отметка чтения уже изменилась. Обновите день и попробуйте ещё раз.")
            if payload.skipped and uow.reading.has_entries(payload.day):
                raise InvalidReadingSkip("На этот день уже записаны страницы. Сначала исправьте записи чтения.")
            if not payload.skipped and (current is None or not current.active):
                raise InvalidReadingSkip("В этот день нет отметки о пропуске.")
            mark = ReadingSkip(day=payload.day, id=current.id if current else self.new_id(),
                               active=payload.skipped, revision=revision + 1, updated_at=now)
            uow.reading.save_skip(mark)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized, mark.id, mark.revision, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)
