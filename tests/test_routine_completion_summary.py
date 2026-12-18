from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from diary.app import create_app
from test_access import ORIGIN, login
from test_activity import walk
from test_entries import diary
from test_linked_routine_habits import make_habit, mark
from test_routine_completions import PATH, make_routine, request

SUMMARY = f"{PATH}/summary"


def test_summary_counts_facts_and_known_minutes_inside_inclusive_period(diary):
    client, _ = diary
    first, *_ = make_routine(client)
    second, *_ = make_routine(client)
    for routine, day, minutes in [
        (first, "2026-10-12", 200),    # Outside the seven-day period.
        (first, "2026-10-13", 8),      # First day.
        (first, "2026-10-19", None),   # Last day, with two distinct complexes.
        (second, "2026-10-19", 17),
        (second, "2026-10-20", 500),   # Outside both periods.
    ]:
        response = client.post(PATH, json=request(routine, day=day, minutes=minutes))
        assert response.status_code == 200
    for day in ("2026-10-12", "2026-10-13", "2026-10-19", "2026-10-20"):
        assert client.put("/api/activity/walk", json=walk(day)).status_code == 200
    query = {"days": 7, "end": "2026-10-19"}
    assert client.get("/api/activity/walk/summary", params=query).json() == {
        "start": "2026-10-13", "end": "2026-10-19", "walk_days": 2, "last_walk_day": "2026-10-19",
    }
    seven = {"start": "2026-10-13", "end": "2026-10-19", "completions": 3,
             "completions_with_minutes": 2, "total_minutes": 25}
    assert client.get(SUMMARY, params=query).json() == seven
    assert client.get(SUMMARY, params={"end": "2026-10-19"}).json() == seven
    assert client.get(SUMMARY, params={"days": 30, "end": "2026-10-19"}).json() == (
        seven | {"start": "2026-09-20", "completions": 4, "completions_with_minutes": 3, "total_minutes": 225}
    )


def test_cancel_removes_known_minutes_and_linked_mark_is_not_double_counted(diary):
    client, _ = diary
    day = client.get("/api/habits/marks").json()["day"]
    habit = make_habit(client)
    unrelated = make_habit(client, name="Ручная зарядка")
    assert mark(client, unrelated, day, "done").status_code == 200
    one, *_ = make_routine(client)
    two, *_ = make_routine(client)
    known = client.post(PATH, json=request(one, day=day, habit_id=habit, minutes=22))
    assert known.status_code == 200
    assert client.post(PATH, json=request(two, day=day)).status_code == 200
    assert client.get("/api/habits/marks", params={"day": day}).json()["marks"]
    query = {"days": 1, "end": day}
    result = {"start": day, "end": day, "completions": 2, "completions_with_minutes": 1, "total_minutes": 22}
    assert client.get(SUMMARY, params=query).json() == result
    assert client.post(f"{PATH}/cancel", json={
        "operation_id": str(uuid4()), "completion_id": known.json()["result_id"], "expected_revision": 1,
    }).status_code == 200
    snapshot = client.get("/api/export").json()
    reply = client.get(SUMMARY, params=query)
    assert reply.status_code == 200 and reply.headers["cache-control"] == "no-store"
    assert reply.json() == result | {"completions": 1, "completions_with_minutes": 0, "total_minutes": None}
    after = client.get("/api/export").json()
    assert after == snapshot | {"exported_at": after["exported_at"]}


def test_default_end_uses_moscow_midnight_and_requires_session(diary, monkeypatch):
    _, database = diary
    now = [int(datetime(2026, 12, 6, 20, 59, 59, tzinfo=UTC).timestamp() * 1000)]
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: now[0])
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        denied = client.get(SUMMARY)
        assert denied.status_code == 401 and denied.headers["cache-control"] == "no-store"
        login(client)
        result = {"start": "2026-11-30", "end": "2026-12-06", "completions": 0,
                  "completions_with_minutes": 0, "total_minutes": None}
        assert client.get(SUMMARY).json() == result
        denied_future = client.get(SUMMARY, params={"end": "2026-12-07"})
        assert denied_future.status_code == 422 and denied_future.json()["field"] == "end"
        now[0] += 1000
        assert client.get(SUMMARY).json() == result | {"start": "2026-12-01", "end": "2026-12-07"}


@pytest.mark.parametrize("query,field", [
    ({"days": 0}, "days"), ({"days": 32}, "days"), ({"days": "1.5"}, "days"),
    ({"end": "2026-02-29"}, "end"), ({"end": "2026-1-2"}, "end"),
])
def test_summary_rejects_bad_query(diary, query, field):
    client, _ = diary
    response = client.get(SUMMARY, params=query)
    assert response.status_code == 422 and response.json()["field"] == field


def test_summary_clamps_on_first_supported_day(diary):
    client, _ = diary
    response = client.get(SUMMARY, params={"end": "0001-01-02", "days": 30})
    assert response.status_code == 200
    assert response.json() == {"start": "0001-01-01", "end": "0001-01-02", "completions": 0,
                               "completions_with_minutes": 0, "total_minutes": None}
