from typing import Annotated, Callable, Literal

from fastapi import FastAPI, Query

from diary.application.activity import GetWalkDay, GetWalkSummary, SetWalkDay, WalkDay, WalkInput, WalkSummary
from diary.application.habits import MarkDay
from diary.interfaces.http.outputs import ReceiptOutput, receipt_output


def register_activity(
    app: FastAPI, read: GetWalkDay, write: SetWalkDay, summary: GetWalkSummary, clock: Callable[[], int],
) -> None:
    @app.get("/api/activity/walk", response_model=WalkDay)
    def get_walk(day: Annotated[MarkDay | None, Query()] = None) -> WalkDay:
        return read.execute(day)

    @app.get("/api/activity/walk/summary", response_model=WalkSummary)
    def get_walk_summary(
        end: Annotated[MarkDay | None, Query()] = None,
        days: Annotated[Literal["7", "30"], Query()] = "7",
    ) -> WalkSummary:
        return summary.execute(end, 30 if days == "30" else 7)

    @app.put("/api/activity/walk", response_model=ReceiptOutput)
    def set_walk(payload: WalkInput) -> ReceiptOutput:
        result = write.execute(payload)
        return receipt_output(result.receipt, result.replayed, clock())
