from datetime import date
from typing import Annotated, Callable

from fastapi import FastAPI, Query
from pydantic import BaseModel

from diary.application.habits import MarkDay
from diary.application.reading import AddReadingEntry, ListReadingDay, ReadingBookTotal, ReadingInput
from diary.domain.books import PageCount
from diary.domain.reading import ReadingEntry
from diary.interfaces.http.outputs import ReceiptOutput, receipt_output, timestamp


class ReadingEntryOutput(BaseModel):
    id: str
    book_id: str
    day: date
    pages: PageCount
    created_at: str


class ReadingDayOutput(BaseModel):
    day: date
    entries: list[ReadingEntryOutput]
    totals: list[ReadingBookTotal]
    total_pages: int


def reading_entry_output(entry: ReadingEntry) -> ReadingEntryOutput:
    return ReadingEntryOutput(
        id=entry.id, book_id=entry.book_id, day=entry.day, pages=entry.pages, created_at=timestamp(entry.created_at),
    )


def register_reading(app: FastAPI, add: AddReadingEntry, read: ListReadingDay, clock: Callable[[], int]) -> None:
    @app.get("/api/reading", response_model=ReadingDayOutput)
    def read_day(day: Annotated[MarkDay | None, Query()] = None) -> ReadingDayOutput:
        result = read.execute(day)
        return ReadingDayOutput(
            day=result.day, entries=[reading_entry_output(entry) for entry in result.entries],
            totals=result.totals, total_pages=result.total_pages,
        )

    @app.post("/api/reading", response_model=ReceiptOutput)
    def add_entry(payload: ReadingInput) -> ReceiptOutput:
        result = add.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())
