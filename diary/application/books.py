from dataclasses import dataclass
from typing import Callable, ContextManager, Protocol
from uuid import UUID

from pydantic import Field

from diary.application.errors import NotFound, RevisionConflict
from diary.application.operations import (
    OperationAction, OperationInput, ReceiptResult, ReceiptStore, RevisionInput, replay_receipt, save_receipt,
)
from diary.domain.books import BookDefinition, BookMetadata, BookRecord, BookStatus, PageCount


class BookInput(BookDefinition, OperationInput):
    status: BookStatus = Field(strict=False)


class BookStatusInput(RevisionInput):
    status: BookStatus = Field(strict=False)


class BookMetadataInput(BookMetadata, RevisionInput):
    total_pages: PageCount | None


class BookStore(Protocol):
    def all(self) -> list[BookRecord]: ...
    def add(self, record: BookRecord) -> None: ...
    def get(self, book_id: str) -> BookRecord | None: ...
    def update_status(self, record: BookRecord) -> None: ...
    def update_metadata(self, record: BookRecord) -> None: ...


class BookUow(Protocol):
    books: BookStore
    receipts: ReceiptStore

    def commit(self) -> None: ...


BookUowFactory = Callable[[], ContextManager[BookUow]]


@dataclass
class ListBooks:
    uow: BookUowFactory

    def execute(self) -> list[BookRecord]:
        with self.uow() as uow:
            return uow.books.all()


@dataclass
class CreateBook:
    uow: BookUowFactory
    clock: Callable[[], int]
    new_id: Callable[[], str]

    def execute(self, payload: BookInput) -> ReceiptResult:
        action = OperationAction.CREATE_BOOK
        normalized = payload.model_dump(mode="json", exclude={"operation_id"})
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            now = self.clock()
            record = BookRecord(
                id=self.new_id(), title=payload.title, author=payload.author, status=payload.status,
                total_pages=payload.total_pages, created_at=now,
            )
            uow.books.add(record)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized, record.id, 1, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


@dataclass
class SetBookStatus:
    uow: BookUowFactory
    clock: Callable[[], int]

    def execute(self, book_id: UUID, payload: BookStatusInput) -> ReceiptResult:
        identifier = str(book_id)
        action = OperationAction.SET_BOOK_STATUS
        normalized: dict[str, object] = {"book_id": identifier, "status": payload.status.value,
                      "expected_revision": payload.expected_revision}
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            record = uow.books.get(identifier)
            if record is None:
                raise NotFound("Книга не найдена.")
            if record.revision != payload.expected_revision:
                raise RevisionConflict("Карточка книги уже изменилась. Обновите список и попробуйте ещё раз.")
            revised = record.model_copy(update={"status": payload.status, "revision": record.revision + 1})
            uow.books.update_status(revised)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized,
                                   revised.id, revised.revision, self.clock())
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)


@dataclass
class EditBookMetadata:
    uow: BookUowFactory
    clock: Callable[[], int]

    def execute(self, book_id: UUID, payload: BookMetadataInput) -> ReceiptResult:
        identifier = str(book_id)
        action = OperationAction.EDIT_BOOK_METADATA
        normalized: dict[str, object] = {
            "book_id": identifier, **payload.model_dump(mode="json", exclude={"operation_id"}),
        }
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            record = uow.books.get(identifier)
            if record is None:
                raise NotFound("Книга не найдена.")
            if record.revision != payload.expected_revision:
                raise RevisionConflict("Карточка книги уже изменилась. Обновите список и попробуйте ещё раз.")
            revised = record.model_copy(update={
                "title": payload.title, "author": payload.author, "total_pages": payload.total_pages,
                "revision": record.revision + 1,
            })
            uow.books.update_metadata(revised)
            receipt = save_receipt(uow.receipts, action, payload.operation_id, normalized,
                                   revised.id, revised.revision, self.clock())
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)
