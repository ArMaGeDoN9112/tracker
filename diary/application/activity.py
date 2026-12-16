from dataclasses import dataclass
from datetime import date
from typing import Callable, ContextManager, Literal, Protocol

from pydantic import BaseModel, Field

from diary.application.errors import ApplicationError, RevisionConflict
from diary.application.habits import MarkDay, moscow_day
from diary.application.operations import (
    OperationAction, OperationInput, ReceiptResult, ReceiptStore, replay_receipt, save_receipt,
)
from diary.domain.activity import WalkMark


class WalkInput(OperationInput):
    day: MarkDay
    walked: bool
    expected_revision: int = Field(ge=0, le=9223372036854775806)


class WalkDay(BaseModel):
    day: date
    walked: bool
    revision: int


WalkSummaryDays = Literal[7, 30]


class WalkTotals(BaseModel):
    walk_days: int
    last_walk_day: date | None


class WalkSummary(WalkTotals):
    start: date
    end: date


class WalkStore(Protocol):
    def get(self, day: date) -> WalkMark | None: ...
    def summarize_recorded_days(self, start: date, end: date) -> WalkTotals: ...
    def save(self, mark: WalkMark) -> None: ...


class WalkUow(Protocol):
    walks: WalkStore
    receipts: ReceiptStore

    def commit(self) -> None: ...


WalkUowFactory = Callable[[], ContextManager[WalkUow]]


class FutureWalkDay(ApplicationError):
    code = "validation"
    field = "day"

    def __init__(self) -> None:
        super().__init__("Нельзя записать прогулку на будущий московский день.")


class FutureWalkSummaryEnd(ApplicationError):
    code = "validation"
    field = "end"

    def __init__(self) -> None:
        super().__init__("Окончание сводки не может быть позже сегодня по Москве.")


class MissingWalkMark(ApplicationError):
    code = "validation"
    field = "walked"

    def __init__(self) -> None:
        super().__init__("В этот день нет отметки о прогулке.")


@dataclass
class GetWalkDay:
    uow: WalkUowFactory
    clock: Callable[[], int]

    def execute(self, selected_day: date | None) -> WalkDay:
        day = selected_day or moscow_day(self.clock())
        with self.uow() as uow:
            mark = uow.walks.get(day)
        return WalkDay(day=day, walked=mark.walked if mark else False, revision=mark.revision if mark else 0)


@dataclass
class GetWalkSummary:
    uow: WalkUowFactory
    clock: Callable[[], int]

    def execute(self, end: date | None, days: WalkSummaryDays = 7) -> WalkSummary:
        today = moscow_day(self.clock())
        last = end if end is not None else today
        if last > today:
            raise FutureWalkSummaryEnd()
        first = date.fromordinal(max(1, last.toordinal() - (days - 1)))
        with self.uow() as uow:
            totals = uow.walks.summarize_recorded_days(first, last)
        return WalkSummary(start=first, end=last, walk_days=totals.walk_days, last_walk_day=totals.last_walk_day)


@dataclass
class SetWalkDay:
    uow: WalkUowFactory
    clock: Callable[[], int]
    new_id: Callable[[], str]

    def execute(self, payload: WalkInput) -> ReceiptResult:
        action = OperationAction.SET_WALK_DAY
        normalized = payload.model_dump(mode="json", exclude={"operation_id"})
        with self.uow() as uow:
            replay = replay_receipt(uow.receipts, action, payload.operation_id, normalized)
            if replay is not None:
                return ReceiptResult(receipt=replay, replayed=True)
            now = self.clock()
            if payload.day > moscow_day(now):
                raise FutureWalkDay()
            current = uow.walks.get(payload.day)
            revision = current.revision if current is not None else 0
            if revision != payload.expected_revision:
                raise RevisionConflict("Отметка прогулки уже изменилась. Обновите день и попробуйте ещё раз.")
            if current is None and not payload.walked:
                raise MissingWalkMark()
            if current is not None and current.walked == payload.walked:
                mark = current
            else:
                mark = WalkMark(day=payload.day, id=current.id if current else self.new_id(),
                                walked=payload.walked, revision=revision + 1, updated_at=now)
                uow.walks.save(mark)
            receipt = save_receipt(uow.receipts, action, payload.operation_id,
                                   normalized, mark.id, mark.revision, now)
            uow.commit()
            return ReceiptResult(receipt=receipt, replayed=False)
