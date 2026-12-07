from enum import StrEnum
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints


class BookStatus(StrEnum):
    WANT_TO_READ = "want_to_read"
    READING = "reading"
    FINISHED = "finished"
    PAUSED = "paused"


BookText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
PageCount = Annotated[int, Field(strict=True, ge=1, le=2147483647)]


class BookMetadata(BaseModel):
    title: BookText
    author: BookText
    total_pages: PageCount | None = None


class BookDefinition(BookMetadata):
    status: BookStatus


class BookRecord(BookDefinition):
    id: str
    created_at: int
    revision: int = Field(default=1, ge=1)
