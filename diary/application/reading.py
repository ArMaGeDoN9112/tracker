from dataclasses import dataclass
from datetime import date
from typing import Callable, ContextManager, Protocol
from uuid import UUID

from pydantic import BaseModel, Field

from diary.application.errors import ApplicationError, NotFound, RevisionConflict
from diary.application.habits import MarkDay, moscow_day
from diary.application.operations import (
    OperationAction, OperationInput, ReceiptResult, ReceiptStore, RevisionInput, replay_receipt, save_receipt,
)
from diary.domain.books import PageCount
from diary.domain.reading import ReadingEntry


class ReadingInput(OperationInput):
    day: MarkDay
    book_id: UUID = Field(strict=False)
    pages: PageCount


class EditReadingInput(RevisionInput):
    pages: PageCount


class ReadingBookTotal(BaseModel):
    book_id: str
    pages: int


class ReadingDay(BaseModel):
    day: date
    entries: list[ReadingEntry]
    totals: list[ReadingBookTotal]
    total_pages: int


class ReadingStore(Protocol):
    def book_exists(self, book_id: str) -> bool: ...
    def entries(self, day: date) -> list[ReadingEntry]: ...
    def add(self, entry: ReadingEntry) -> None: ...
    def get(self, entry_id: str) -> ReadingEntry | None: ...
    def update(self, entry: ReadingEntry) -> None: ...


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
        per_book: dict[str, int] = {}
        for entry in entries:
            per_book[entry.book_id] = per_book.get(entry.book_id, 0) + entry.pages
        return ReadingDay(
            day=day, entries=entries, total_pages=sum(per_book.values()),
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
