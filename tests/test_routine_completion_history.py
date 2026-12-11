from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from diary.app import create_app
from diary.infrastructure.routines import SqliteRoutines
from test_access import ORIGIN, login
from test_entries import diary
from test_routine_completions import PATH, make_routine, request
from test_routines import URL


def history_path(routine_id: str) -> str:
    return f"{URL}/{routine_id}/completions"


def test_history_reads_only_active_rows_in_period_and_never_writes(diary):
    client, _ = diary
    routine, *_ = make_routine(client)
    other, *_ = make_routine(client)

    def complete(which, day, minutes):
        result = client.post(PATH, json=request(which, day=day, minutes=minutes))
        assert result.status_code == 200
        return result.json()["result_id"]

    complete(routine, "2026-09-30", 45)
    first = complete(routine, "2026-10-01", None)
    replaced = complete(routine, "2026-10-03", 15)
    cancelled = complete(routine, "2026-10-02", 5)
    complete(routine, "2026-10-08", 30)
    complete(other, "2026-10-07", 99)
    last = complete(routine, "2026-10-07", 8)
    for completion in (replaced, cancelled):
        assert client.post(f"{PATH}/cancel", json={
            "operation_id": str(uuid4()), "completion_id": completion, "expected_revision": 1,
        }).status_code == 200
    replacement = complete(routine, "2026-10-03", 22)
    assert replacement != replaced
    assert client.put(f"{PATH}/{last}/minutes", json={
        "operation_id": str(uuid4()), "minutes": 10, "expected_revision": 1,
    }).status_code == 200
    before = client.get("/api/export").json()
    response = client.get(history_path(routine.upper()), params={"end": "2026-10-07"})
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    expected = {"routine_id": routine, "start": "2026-10-01", "end": "2026-10-07", "completions": [
        {"id": last, "day": "2026-10-07", "minutes": 10},
        {"id": replacement, "day": "2026-10-03", "minutes": 22},
        {"id": first, "day": "2026-10-01", "minutes": None},
    ]}
    assert response.json() == expected
    assert client.get(history_path(routine), params={"end": "2026-10-07"}).json() == expected
    empty = client.get(history_path(routine), params={"end": "2026-10-02", "days": 1})
    assert empty.json() == expected | {"start": "2026-10-02", "end": "2026-10-02", "completions": []}
    after = client.get("/api/export").json()
    assert after == before | {"exported_at": after["exported_at"]}


def test_range_uses_moscow_midnight_and_clamps_at_first_day(diary, monkeypatch):
    client, database = diary
    routine, *_ = make_routine(client)
    path = history_path(routine)
    now = [int(datetime(2026, 12, 5, 20, 59, 59, tzinfo=UTC).timestamp() * 1000)]
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: now[0])
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as fresh:
        login(fresh)
        empty = {"routine_id": routine, "start": "2026-11-29", "end": "2026-12-05", "completions": []}
        assert fresh.get(path).json() == empty
        future = fresh.get(path, params={"end": "2026-12-06"})
        assert future.status_code == 422 and future.json()["field"] == "end"
        now[0] += 1000
        assert fresh.get(path).json() == empty | {"start": "2026-11-30", "end": "2026-12-06"}
        earliest = fresh.get(path, params={"days": 31, "end": "0001-01-02"})
        assert earliest.json() == empty | {"start": "0001-01-01", "end": "0001-01-02"}


@pytest.mark.parametrize("query, field", [
    ({"days": 0}, "days"), ({"days": 32}, "days"), ({"days": "1.5"}, "days"),
    ({"end": "2026-02-29"}, "end"), ({"end": "2026-1-2"}, "end"),
])
def test_bad_range_does_not_read_history(diary, query, field):
    client, _ = diary
    routine, *_ = make_routine(client)
    result = client.get(history_path(routine), params=query)
    assert result.status_code == 422 and result.json()["field"] == field
    assert result.headers["cache-control"] == "no-store"


def test_missing_private_and_unavailable_are_not_empty(diary, monkeypatch):
    client, _ = diary
    routine, *_ = make_routine(client)
    assert client.get(history_path(str(uuid4()))).status_code == 404
    assert client.get(history_path("invalid")).status_code == 422

    def unavailable(*args):
        raise OperationalError("read completion history", {}, RuntimeError("synthetic outage"))

    with monkeypatch.context() as patch:
        patch.setattr(SqliteRoutines, "completion_history", unavailable)
        error = client.get(history_path(routine))
        assert error.status_code == 503 and error.headers["cache-control"] == "no-store"
        assert "completions" not in error.json()
    assert client.get(history_path(routine)).json()["completions"] == []
    client.cookies.clear()
    denied = client.get(history_path(routine))
    assert denied.status_code == 401 and denied.headers["cache-control"] == "no-store"
