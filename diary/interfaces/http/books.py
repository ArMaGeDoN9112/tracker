from typing import Callable
from uuid import UUID

from fastapi import FastAPI

from diary.application.books import BookInput, BookMetadataInput, BookStatusInput, CreateBook, EditBookMetadata, ListBooks, SetBookStatus
from diary.domain.books import BookDefinition, BookRecord
from diary.interfaces.http.outputs import ReceiptOutput, receipt_output, timestamp


class BookOutput(BookDefinition):
    id: str
    created_at: str


class BookCatalogOutput(BookOutput):
    revision: int


def book_output(record: BookRecord) -> BookOutput:
    return BookOutput(
        id=record.id, title=record.title, author=record.author, total_pages=record.total_pages,
        status=record.status, created_at=timestamp(record.created_at),
    )


def register_books(
    app: FastAPI, create: CreateBook, list_books: ListBooks, set_status: SetBookStatus,
    edit_metadata: EditBookMetadata, clock: Callable[[], int],
) -> None:
    @app.get("/api/books", response_model=list[BookCatalogOutput])
    def read_books() -> list[BookCatalogOutput]:
        return [BookCatalogOutput(**book_output(record).model_dump(), revision=record.revision)
                for record in list_books.execute()]

    @app.post("/api/books", response_model=ReceiptOutput)
    def create_book(payload: BookInput) -> ReceiptOutput:
        result = create.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.put("/api/books/{book_id}/status", response_model=ReceiptOutput)
    def update_status(book_id: UUID, payload: BookStatusInput) -> ReceiptOutput:
        result = set_status.execute(book_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.put("/api/books/{book_id}/metadata", response_model=ReceiptOutput)
    def update_metadata(book_id: UUID, payload: BookMetadataInput) -> ReceiptOutput:
        result = edit_metadata.execute(book_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())
