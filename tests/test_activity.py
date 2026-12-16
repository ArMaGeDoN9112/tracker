from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from diary.app import create_app
from diary.domain.time import milliseconds
from test_access import ORIGIN, login
from test_entries import diary


URL = "/api/activity/walk"


def walk(day="2000-01-01", walked=True, expected_revision=0):
    return {"operation_id": str(uuid4()), "day": day, "walked": walked, "expected_revision": expected_revision}


def test_walk_mark_replay_undo_and_export_are_independent_of_named_habits(diary):
    client, _ = diary
    habit = client.post("/api/habits", json={
        "operation_id": str(uuid4()), "name": "Прогулка", "kind": "check",
    }).json()
    day = "2000-01-01"
    assert client.get(URL, params={"day": day}).json() == {"day": day, "walked": False, "revision": 0}
    assert client.put(URL, json=walk(walked=False)).status_code == 422
    payload = walk()
    response = client.put(URL, json=payload)
    assert response.status_code == 200
    receipt = response.json()
    assert receipt["result_id"] != habit["result_id"]
    assert client.put(URL, json=payload).json() == receipt | {"replayed": True}
    assert client.put(URL, json=payload | {"walked": False}).json()["code"] == "operation_conflict"
    assert client.put(URL, json=walk()).json()["code"] == "revision_conflict"
    assert client.put(URL, json=walk(expected_revision=1)).json()["revision"] == 1
    assert client.get(URL, params={"day": day}).json() == {"day": day, "walked": True, "revision": 1}
    export = client.get("/api/export").json()
    assert export["walk_marks"] == [{"day": day, "id": receipt["result_id"], "updated_at": receipt["completed_at"]}]
    assert export["habit_marks"] == []
    removed = walk(walked=False, expected_revision=1)
    assert client.put(URL, json=removed).json()["revision"] == 2
    assert client.put(URL, json=removed).json()["replayed"] is True
    assert client.put(URL, json=payload).json()["replayed"] is True
    assert client.get(URL, params={"day": day}).json() == {"day": day, "walked": False, "revision": 2}
    assert client.get("/api/export").json()["walk_marks"] == []
    restored = client.put(URL, json=walk(expected_revision=2)).json()
    assert restored["revision"] == 3 and restored["result_id"] == receipt["result_id"]


def test_same_day_manual_habit_and_walk_can_be_removed_independently(diary):
    client, _ = diary
    created = client.post("/api/habits", json={
        "operation_id": str(uuid4()), "name": "Прогулка", "kind": "check",
    })
    assert created.status_code == 200
    day = client.get(URL).json()["day"]
    marks_url = f"/api/habits/{created.json()['result_id']}/marks"

    def mark_habit(status, expected_revision):
        response = client.post(marks_url, json={
            "operation_id": str(uuid4()), "day": day,
            "status": status, "expected_revision": expected_revision,
        })
        assert response.status_code == 200
        return response.json()["revision"]

    habit_revision = mark_habit("not_done", 0)
    assert client.get(URL, params={"day": day}).json() == {
        "day": day, "walked": False, "revision": 0,
    }
    recorded = client.put(URL, json=walk(day))
    assert recorded.status_code == 200
    marks = client.get("/api/habits/marks", params={"day": day})
    assert [mark["status"] for mark in marks.json()["marks"]] == ["not_done"]

    cleared_revision = mark_habit(None, habit_revision)
    assert client.get(URL, params={"day": day}).json()["walked"] is True
    mark_habit("done", cleared_revision)

    cleared_walk = client.put(
        URL, json=walk(day, walked=False, expected_revision=recorded.json()["revision"]),
    )
    assert cleared_walk.status_code == 200
    assert client.get(URL, params={"day": day}).json()["walked"] is False
    marks = client.get("/api/habits/marks", params={"day": day})
    assert [mark["status"] for mark in marks.json()["marks"]] == ["done"]


def test_walk_day_changes_at_moscow_midnight_and_rejects_future_write(diary, monkeypatch):
    _, database = diary
    now = [milliseconds(datetime(2026, 12, 6, 20, 59, 59, tzinfo=UTC))]
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: now[0])
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        login(client)
        csrf = client.get("/api/auth/csrf").json()["csrf_token"]
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": csrf})
        before = client.get(URL)
        assert before.headers["cache-control"] == "no-store"
        assert before.json()["day"] == "2026-12-06"
        assert client.put(URL, json=walk("2026-12-06")).status_code == 200
        future = walk("2026-12-07")
        assert client.put(URL, json=future).status_code == 422
        now[0] += 1000
        assert client.get(URL).json() == {"day": "2026-12-07", "walked": False, "revision": 0}
        assert client.put(URL, json=future).status_code == 200
        assert client.get(URL, params={"day": "2026-12-06"}).json()["walked"] is True
        assert [row["day"] for row in client.get("/api/export").json()["walk_marks"]] == [
            "2026-12-06", "2026-12-07",
        ]


@pytest.mark.parametrize("change", [{"walked": 1}, {"walked": "true"}, {"day": "2026-02-29"},
                                    {"expected_revision": -1}, {"operation_id": "invalid"},
                                    {"minutes": 10}, {"steps": 500}, {"route": []}])
def test_walk_only_accepts_a_strict_day_mark(diary, change):
    client, _ = diary
    assert client.put(URL, json=walk() | change).status_code == 422
    assert client.get("/api/export").json()["walk_marks"] == []


def test_walk_requires_private_session_valid_origin_and_csrf(diary):
    client, _ = diary
    assert client.put(URL, json=walk(), headers={"Origin": "https://other.invalid"}).status_code == 403
    del client.headers["X-CSRF-Token"]
    assert client.put(URL, json=walk()).status_code == 403
    client.cookies.clear()
    assert client.get(URL).status_code == 401
    assert client.put(URL, json=walk()).status_code == 401


def test_two_writes_with_same_walk_revision_only_apply_once(diary):
    client, _ = diary
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda p: client.put(URL, json=p), [walk(), walk()]))
    assert sorted(response.status_code for response in responses) == [200, 409]
    assert len(client.get("/api/export").json()["walk_marks"]) == 1
    assert client.get(URL, params={"day": "2000-01-01"}).json()["revision"] == 1


WEEK_URL = f"{URL}/summary"


def test_walk_week_counts_only_active_days_inside_inclusive_period(diary):
    client, _ = diary
    end = "2000-03-03"
    params = {"end": end}
    empty = {"start": "2000-02-26", "end": end, "walk_days": 0, "last_walk_day": None}
    assert client.get(WEEK_URL, params=params).json() == empty

    for day in ("2000-02-25", "2000-02-26", "2000-02-29", end, "2000-03-04"):
        assert client.put(URL, json=walk(day)).status_code == 200
    assert client.put(URL, json=walk("2000-02-29", expected_revision=1)).json()["revision"] == 1
    assert client.get(WEEK_URL, params=params).json() == empty | {"walk_days": 3, "last_walk_day": end}
    assert client.put(URL, json=walk("2000-02-29", walked=False, expected_revision=1)).status_code == 200
    assert client.get(WEEK_URL, params=params).json() == empty | {"walk_days": 2, "last_walk_day": end}


def test_walk_week_resolves_default_end_at_moscow_midnight_and_rejects_future_end(diary, monkeypatch):
    _, database = diary
    now = [milliseconds(datetime(2026, 12, 6, 20, 59, 59, tzinfo=UTC))]
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: now[0])
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        assert client.get(WEEK_URL).status_code == 401
        assert client.get(WEEK_URL, params={"days": 30}).status_code == 401
        login(client)
        csrf = client.get("/api/auth/csrf").json()["csrf_token"]
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": csrf})
        assert client.put(URL, json=walk("2026-11-30")).status_code == 200
        before = client.get(WEEK_URL)
        assert before.headers["cache-control"] == "no-store"
        assert before.json() == {"start": "2026-11-30", "end": "2026-12-06", "walk_days": 1, "last_walk_day": "2026-11-30"}
        before_30 = client.get(WEEK_URL, params={"days": 30})
        assert before_30.headers["cache-control"] == "no-store"
        assert before_30.json() == {"start": "2026-11-07", "end": "2026-12-06", "walk_days": 1, "last_walk_day": "2026-11-30"}
        future = client.get(WEEK_URL, params={"end": "2026-12-07", "days": 30})
        assert future.status_code == 422 and future.json()["field"] == "end"
        now[0] += 1_000
        assert client.get(WEEK_URL).json() == {"start": "2026-12-01", "end": "2026-12-07", "walk_days": 0, "last_walk_day": None}
        assert client.get(WEEK_URL, params={"days": 30}).json() == {
            "start": "2026-11-08", "end": "2026-12-07", "walk_days": 1, "last_walk_day": "2026-11-30",
        }


def test_walk_week_validates_date_and_clamps_at_first_supported_day(diary):
    client, _ = diary
    for end in ("2026-2-2", "2026-02-29"):
        response = client.get(WEEK_URL, params={"end": end})
        assert response.status_code == 422 and response.json()["field"] == "end"
    for days in (7, 30):
        assert client.get(WEEK_URL, params={"end": "0001-01-01", "days": days}).json() == {
            "start": "0001-01-01", "end": "0001-01-01", "walk_days": 0, "last_walk_day": None,
        }


def test_walk_summary_30_days_counts_inclusive_boundaries_and_excludes_cancelled(diary):
    client, _ = diary
    end = "2000-03-03"
    params = {"end": end, "days": 30}
    expected = {"start": "2000-02-03", "end": end, "walk_days": 0, "last_walk_day": None}
    assert client.get(WEEK_URL, params=params).json() == expected
    for day in ("2000-02-02", "2000-02-03", "2000-02-25", "2000-02-26", end, "2000-03-04"):
        assert client.put(URL, json=walk(day)).status_code == 200
    assert client.get(WEEK_URL, params=params).json() == expected | {"walk_days": 4, "last_walk_day": end}
    assert client.put(URL, json=walk("2000-02-03", walked=False, expected_revision=1)).status_code == 200
    assert client.get(WEEK_URL, params=params).json() == expected | {"walk_days": 3, "last_walk_day": end}
    week = {"start": "2000-02-26", "end": end, "walk_days": 2, "last_walk_day": end}
    assert client.get(WEEK_URL, params={"end": end, "days": 7}).json() == week
    assert client.get(WEEK_URL, params={"end": end}).json() == week
    assert client.put(URL, json=walk(end, walked=False, expected_revision=1)).status_code == 200
    assert client.get(WEEK_URL, params=params).json() == expected | {
        "walk_days": 2, "last_walk_day": "2000-02-26",
    }
    assert client.get(WEEK_URL, params={"end": end}).json() == week | {
        "walk_days": 1, "last_walk_day": "2000-02-26",
    }


@pytest.mark.parametrize("days", ["", "0", "8", "31", "30.0", "month"])
def test_walk_summary_rejects_unsupported_period(diary, days):
    client, _ = diary
    response = client.get(WEEK_URL, params={"days": days})
    assert response.status_code == 422 and response.json()["field"] == "days"
