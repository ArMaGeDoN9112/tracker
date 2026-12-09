from uuid import uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError

from diary.infrastructure.database import database_engine
from diary.infrastructure.routines import SqliteRoutines
from diary.tables import operation_receipt
from test_entries import diary
from test_linked_routine_habits import make_habit
from test_routine_completions import PATH, make_routine, request
from test_routines import EXERCISES, URL


def day_path(routine_id):
    return f"{URL}/{routine_id}/completion"


def test_day_uses_frozen_plan_and_never_creates_receipt(diary):
    client, database = diary
    routine_id, time_id, check_id = make_routine(client)
    other, *_ = make_routine(client)  # Same display name, different routine.
    path = day_path(routine_id)
    day = "2026-10-19"

    def read(day=day):
        response = client.get(path, params={"day": day})
        assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
        assert response.json()["day"] == day and response.json()["routine_id"] == routine_id
        return response.json()["completion"]

    assert read() is None
    saved = client.post(PATH, json=request(routine_id, minutes=8))
    assert saved.status_code == 200
    assert client.post(PATH, json=request(other, minutes=72)).status_code == 200
    assert client.put(f"{EXERCISES}/{time_id}/name", json={
        "operation_id": str(uuid4()), "expected_revision": 1, "name": "После отметки",
    }).status_code == 200
    assert client.put(f"{URL}/{routine_id}/items", json={
        "operation_id": str(uuid4()), "expected_revision": 1,
        "items": [{"exercise_id": check_id}, {"exercise_id": time_id, "planned_count": 50}],
    }).status_code == 200
    before = client.get("/api/export").json()
    recorded = next(row for row in before["routine_completions"] if row["id"] == saved.json()["result_id"])
    engine = database_engine(database)
    try:
        stmt = select(func.count()).select_from(operation_receipt)
        with engine.connect() as connection:
            count = connection.scalar(stmt)
        expected = {key: value for key, value in recorded.items() if key != "day"} | {"revision": 1}
        assert read() == expected
        assert read() == expected
        assert read("2026-10-18") is None
        assert read("2026-10-20") is None
        assert client.get(day_path(other), params={"day": day}).json()["completion"]["minutes"] == 72
        assert [row["planned_count"] for row in expected["snapshot"]["items"]] == [30, None, 45]
        assert expected["snapshot"]["items"][0]["name"] == "Тестовое упражнение: time"
        with engine.connect() as connection:
            assert connection.scalar(stmt) == count
    finally:
        engine.dispose()
    after = client.get("/api/export").json()
    assert {k: v for k, v in before.items() if k != "exported_at"} == {
        k: v for k, v in after.items() if k != "exported_at"
    }


def test_cancel_hides_exact_link_and_read_returns_replacement(diary):
    client, _ = diary
    routine_id, *_ = make_routine(client)
    day = client.get("/api/habits/marks").json()["day"]
    habit = make_habit(client)
    params = {"day": day}
    path = day_path(routine_id.upper())
    payload = request(routine_id, day=day, habit_id=habit)
    first = client.post(PATH, json=payload).json()
    linked = client.get(path, params=params).json()
    assert linked["routine_id"] == routine_id
    assert linked["completion"]["id"] == first["result_id"] and linked["completion"]["habit_id"] == habit
    assert linked["completion"]["minutes"] is None
    reply = client.post(f"{PATH}/cancel", json={
        "operation_id": str(uuid4()), "completion_id": first["result_id"], "expected_revision": 1,
    })
    assert reply.status_code == 200
    assert client.get(path, params=params).json()["completion"] is None
    second = client.post(PATH, json=request(routine_id, day=day, minutes=4)).json()
    assert client.post(PATH, json=payload).json() == first | {"replayed": True}
    active = client.get(path, params=params).json()["completion"]
    assert active["id"] == second["result_id"] != first["result_id"]
    assert active["minutes"] == 4 and active["revision"] == 1 and active["habit_id"] is None


@pytest.mark.parametrize("day", [None, "2026-10-19T00:00:00Z", "2026-2-01", "2026-02-29", "02026-02-01"])
def test_day_requires_valid_calendar_date(diary, day):
    client, _ = diary
    routine_id, *_ = make_routine(client)
    response = client.get(day_path(routine_id), params={} if day is None else {"day": day})
    assert response.status_code == 422 and response.headers["cache-control"] == "no-store"


def test_missing_private_and_unavailable_are_not_empty(diary, monkeypatch):
    client, _ = diary
    routine_id, *_ = make_routine(client)
    params = {"day": "2026-10-19"}
    assert client.get(day_path(str(uuid4())), params=params).status_code == 404
    assert client.get(day_path("not-a-uuid"), params=params).status_code == 422

    def unavailable(*args):
        raise OperationalError("read completion", {}, RuntimeError("synthetic outage"))

    with monkeypatch.context() as patch:
        patch.setattr(SqliteRoutines, "active_completion", unavailable)
        response = client.get(day_path(routine_id), params=params)
        assert response.status_code == 503 and response.headers["cache-control"] == "no-store"
        assert "completion" not in response.json()
    client.cookies.clear()
    response = client.get(day_path(routine_id), params=params)
    assert response.status_code == 401 and response.headers["cache-control"] == "no-store"
