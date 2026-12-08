from typing import Annotated, Callable

from fastapi import FastAPI, Query

from diary.application.activity import GetWalkDay, SetWalkDay, WalkDay, WalkInput
from diary.application.habits import MarkDay
from diary.interfaces.http.outputs import ReceiptOutput, receipt_output


def register_activity(app: FastAPI, read: GetWalkDay, write: SetWalkDay, clock: Callable[[], int]) -> None:
    @app.get("/api/activity/walk", response_model=WalkDay)
    def get_walk(day: Annotated[MarkDay | None, Query()] = None) -> WalkDay:
        return read.execute(day)

    @app.put("/api/activity/walk", response_model=ReceiptOutput)
    def set_walk(payload: WalkInput) -> ReceiptOutput:
        result = write.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())
