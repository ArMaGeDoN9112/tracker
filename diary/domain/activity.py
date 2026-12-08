from datetime import date

from pydantic import BaseModel, Field


class WalkMark(BaseModel):
    day: date
    id: str
    walked: bool
    revision: int = Field(ge=1)
    updated_at: int
