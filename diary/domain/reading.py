from datetime import date

from pydantic import BaseModel, Field

from diary.domain.books import PageCount


class ReadingEntry(BaseModel):
    id: str
    book_id: str
    day: date
    pages: PageCount
    created_at: int
    revision: int = Field(default=1, ge=1)
    deleted_at: int | None = None
