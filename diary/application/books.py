from dataclasses import dataclass
from typing import Callable, ContextManager, Protocol

from pydantic import Field

from diary.application.operations import (
    OperationAction, OperationInput, ReceiptResult, ReceiptStore, replay_receipt, save_receipt,
)
from diary.domain.books import BookDefinition, BookRecord, BookStatus


class BookInput(BookDefinition, OperationInput):
    status: BookStatus = Field(strict=False)


class BookStore(Protocol):
    def all(self) -> list[BookRecord]: ...
    def add(self, record: BookRecord) -> None: ...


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
