from datetime import date

from pydantic import BaseModel

from diary.domain.books import PageCount


class ReadingEntry(BaseModel):
    id: str
    book_id: str
    day: date
    pages: PageCount
    created_at: int
