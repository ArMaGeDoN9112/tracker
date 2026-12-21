from datetime import date
from typing import Annotated, Callable
from uuid import UUID

from fastapi import FastAPI, Query
from pydantic import BaseModel

from diary.application.habits import HabitDayState, MarkDay
from diary.application.operations import RevisionInput
from diary.application.reading import (
    AddReadingEntry, BookReadingStats, DeleteReadingEntry, EditReadingEntry, EditReadingInput, GetReadingSummary,
    ListBookReadingStats, ListReadingDay, ListRecentBookReading, ReadingBookTotal, ReadingInput, ReadingSkipInput,
    ReadingSummary, SetReadingSkip,
)
from diary.domain.books import PageCount
from diary.domain.reading import ReadingEntry
from diary.interfaces.http.outputs import ReceiptOutput, receipt_output, timestamp


class ReadingEntryFacts(BaseModel):
    id: str
    book_id: str
    day: date
    pages: PageCount
    created_at: str


class ReadingEntryOutput(ReadingEntryFacts):
    revision: int


class ReadingDayOutput(BaseModel):
    day: date
    entries: list[ReadingEntryOutput]
    totals: list[ReadingBookTotal]
    total_pages: int
    status: HabitDayState
    skip_revision: int


class RecentReadingOutput(BaseModel):
    entries: list[ReadingEntryOutput]
    has_more: bool


def reading_entry_output(entry: ReadingEntry) -> ReadingEntryOutput:
    return ReadingEntryOutput(
        id=entry.id, book_id=entry.book_id, day=entry.day, pages=entry.pages, created_at=timestamp(entry.created_at),
        revision=entry.revision,
    )


def register_reading(
    app: FastAPI, add: AddReadingEntry, read: ListReadingDay, edit: EditReadingEntry,
    delete: DeleteReadingEntry, set_skip: SetReadingSkip, summary: GetReadingSummary,
    book_stats: ListBookReadingStats, recent: ListRecentBookReading, clock: Callable[[], int],
) -> None:
    @app.get("/api/reading", response_model=ReadingDayOutput)
    def read_day(day: Annotated[MarkDay | None, Query()] = None) -> ReadingDayOutput:
        result = read.execute(day)
        return ReadingDayOutput(
            day=result.day, entries=[reading_entry_output(entry) for entry in result.entries],
            totals=result.totals, total_pages=result.total_pages,
            status=result.status, skip_revision=result.skip_revision,
        )

    @app.get("/api/reading/summary", response_model=ReadingSummary)
    def read_summary(
        days: Annotated[int, Query(ge=1, le=31)] = 7,
        end: Annotated[MarkDay | None, Query()] = None,
    ) -> ReadingSummary:
        return summary.execute(days, end)

    @app.get("/api/reading/book-stats", response_model=list[BookReadingStats])
    def read_book_stats() -> list[BookReadingStats]:
        return book_stats.execute()

    @app.get("/api/reading/books/{book_id}/recent", response_model=RecentReadingOutput)
    def read_recent(book_id: UUID, limit: Annotated[int, Query(ge=1, le=50)] = 20) -> RecentReadingOutput:
        result = recent.execute(book_id, limit)
        return RecentReadingOutput(
            entries=[reading_entry_output(entry) for entry in result.entries], has_more=result.has_more,
        )

    @app.post("/api/reading", response_model=ReceiptOutput)
    def add_entry(payload: ReadingInput) -> ReceiptOutput:
        result = add.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.put("/api/reading/{entry_id}", response_model=ReceiptOutput)
    def edit_entry(entry_id: UUID, payload: EditReadingInput) -> ReceiptOutput:
        result = edit.execute(entry_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.post("/api/reading/{entry_id}/delete", response_model=ReceiptOutput)
    def delete_entry(entry_id: UUID, payload: RevisionInput) -> ReceiptOutput:
        result = delete.execute(entry_id, payload)
        return receipt_output(result.receipt, result.replayed, clock())

    @app.post("/api/reading/skip", response_model=ReceiptOutput)
    def mark_skip(payload: ReadingSkipInput) -> ReceiptOutput:
        result = set_skip.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())
