from typing import Annotated, Callable

from fastapi import FastAPI, Query

from diary.application.activity import GetWalkDay, GetWalkWeek, SetWalkDay, WalkDay, WalkInput, WalkWeek
from diary.application.habits import MarkDay
from diary.interfaces.http.outputs import ReceiptOutput, receipt_output


def register_activity(
    app: FastAPI, read: GetWalkDay, write: SetWalkDay, week: GetWalkWeek, clock: Callable[[], int],
) -> None:
    @app.get("/api/activity/walk", response_model=WalkDay)
    def get_walk(day: Annotated[MarkDay | None, Query()] = None) -> WalkDay:
        return read.execute(day)

    @app.get("/api/activity/walk/summary", response_model=WalkWeek)
    def get_walk_week(end: Annotated[MarkDay | None, Query()] = None) -> WalkWeek:
        return week.execute(end)

    @app.put("/api/activity/walk", response_model=ReceiptOutput)
    def set_walk(payload: WalkInput) -> ReceiptOutput:
        result = write.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())
