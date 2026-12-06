from typing import Callable

from fastapi import FastAPI

from diary.application.books import BookInput, CreateBook, ListBooks
from diary.domain.books import BookDefinition, BookRecord
from diary.interfaces.http.outputs import ReceiptOutput, receipt_output, timestamp


class BookOutput(BookDefinition):
    id: str
    created_at: str


def book_output(record: BookRecord) -> BookOutput:
    return BookOutput(
        id=record.id, title=record.title, author=record.author, total_pages=record.total_pages,
        status=record.status, created_at=timestamp(record.created_at),
    )


def register_books(app: FastAPI, create: CreateBook, list_books: ListBooks, clock: Callable[[], int]) -> None:
    @app.get("/api/books", response_model=list[BookOutput])
    def read_books() -> list[BookOutput]:
        return [book_output(record) for record in list_books.execute()]

    @app.post("/api/books", response_model=ReceiptOutput)
    def create_book(payload: BookInput) -> ReceiptOutput:
        result = create.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())
