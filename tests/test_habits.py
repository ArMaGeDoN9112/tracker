from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from diary.app import create_app
from diary.domain.time import milliseconds
from test_access import ORIGIN, login
from test_entries import diary


def test_create_list_and_export_habits(diary):
    client, _ = diary
    assert client.get("/api/habits").json() == []
    check = {"operation_id": str(uuid4()), "name": "  Прогулка  ", "kind": "check"}
    count = {"operation_id": str(uuid4()), "name": "Чтение", "kind": "quantity",
             "unit": "страницы", "description": "Сколько прочитано"}
    ids = []
    for payload in (check, count):
        response = client.post("/api/habits", json=payload)
        assert response.status_code == 200
        receipt = response.json()
        ids.append(receipt["result_id"])
        assert receipt["action"] == "create_habit"
        assert receipt["replayed"] is False
        replay = client.post("/api/habits", json=payload).json()
        assert replay["result_id"] == receipt["result_id"]
        assert replay["replayed"] is True
        assert client.post("/api/habits", json=payload | {"name": "Другое"}).status_code == 409
    habits = client.get("/api/habits")
    assert habits.status_code == 200
    assert habits.headers["cache-control"] == "no-store"
    indexed = {h["id"]: h for h in habits.json()}
    assert set(indexed) == set(ids)
    assert indexed[ids[0]]["name"] == "Прогулка"
    assert indexed[ids[0]]["unit"] is None
    assert indexed[ids[1]]["unit"] == "страницы"
    assert client.get("/api/export").json()["habits"] == habits.json()


@pytest.mark.parametrize("changes", [
    {"name": "   "}, {"name": "x" * 121}, {"description": "x" * 501},
    {"kind": "unknown"}, {"kind": "quantity"}, {"unit": "км"}, {"unit": 12},
])
def test_invalid_habit_does_not_create_record(diary, changes):
    client, _ = diary
    payload = {"operation_id": str(uuid4()), "name": "Прогулка", "kind": "check"}
    assert client.post("/api/habits", json=payload | changes).status_code == 422
    assert client.get("/api/habits").json() == []


def test_habits_reuse_session_and_csrf(diary):
    client, _ = diary
    payload = {"operation_id": str(uuid4()), "name": "Прогулка", "kind": "check"}
    del client.headers["X-CSRF-Token"]
    assert client.post("/api/habits", json=payload).status_code == 403
    client.cookies.clear()
    assert client.get("/api/habits").status_code == 401
    assert client.post("/api/habits", json=payload).status_code == 401


@pytest.fixture
def marked_habit(diary, monkeypatch):
    _, database = diary
    # 20:59:59 UTC and 21:00:00 UTC straddle two Moscow days.
    start = datetime(2026, 10, 19, 20, 59, 59, tzinfo=UTC)
    clock = [milliseconds(start)]
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: clock[0])
    # Clock is injected when the app is created, so restart against the same test database.
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as restarted:
        login(restarted)
        restarted.headers.update({"Origin": ORIGIN, "X-CSRF-Token": restarted.get("/api/auth/csrf").json()["csrf_token"]})
        created = restarted.post("/api/habits", json={
            "operation_id": str(uuid4()), "name": "Прогулка", "kind": "check",
        })
        assert created.status_code == 200
        yield restarted, created.json()["result_id"], clock


def test_habit_mark_moscow_days_revision_retry_and_export(marked_habit):
    client, habit_id, clock = marked_habit
    url = f"/api/habits/{habit_id}/marks"
    day = "/api/habits/marks"
    assert client.get(day).json() == {"day": "2026-10-19", "marks": []}
    first = {"operation_id": str(uuid4()), "day": "2026-10-19", "status": "not_done", "expected_revision": 0}
    response = client.post(url, json=first)
    assert response.status_code == 200, response.json()
    mark_id = response.json()["result_id"]
    assert client.get(day).json()["marks"][0]["status"] == "not_done"
    clock[0] += 1000
    empty = client.get(day)
    assert empty.headers["cache-control"] == "no-store"
    assert empty.json() == {"day": "2026-10-20", "marks": []}
    edited = first | {"operation_id": str(uuid4()), "status": "done", "expected_revision": 1}
    update = client.post(url, json=edited).json()
    assert (update["result_id"], update["revision"]) == (mark_id, 2)
    assert client.post(url, json=first).json()["replayed"] is True
    assert client.post(url, json=first | {"day": "2026-10-20"}).status_code == 409
    stale = client.post(url, json=first | {"operation_id": str(uuid4())})
    assert stale.status_code == 409
    assert stale.json()["code"] == "revision_conflict"
    marks = client.get(day, params={"day": first["day"]}).json()["marks"]
    assert marks == [{
        "id": mark_id, "habit_id": habit_id, "day": first["day"], "status": "done",
        "revision": 2, "updated_at": "2026-10-19T21:00:00.000Z",
    }]
    export = client.get("/api/export").json()
    assert export["schema_version"] == 7
    assert export["habit_marks"] == marks


def test_invalid_habit_marks_do_not_write(marked_habit):
    client, habit_id, _ = marked_habit
    url = f"/api/habits/{habit_id}/marks"
    payload = {"operation_id": str(uuid4()), "day": "2026-10-19", "status": "done", "expected_revision": 0}
    for change in (
        {"day": "2026-10-18"}, {"day": "2026-10-20"}, {"day": "2026-02-29"},
        {"day": "1792400000"}, {"day": 1792400000}, {"status": "skipped"}, {"expected_revision": -1},
    ):
        assert client.post(url, json=payload | change).status_code == 422
    assert client.get("/api/habits/marks?day=1792400000").status_code == 422
    assert client.post(f"/api/habits/{uuid4()}/marks", json=payload).status_code == 404
    quantity = client.post("/api/habits", json={
        "operation_id": str(uuid4()), "name": "Страницы", "kind": "quantity", "unit": "стр.",
    }).json()["result_id"]
    assert client.post(f"/api/habits/{quantity}/marks", json=payload).status_code == 422
    client.headers.pop("X-CSRF-Token")
    assert client.post(url, json=payload).status_code == 403
    client.cookies.clear()
    assert client.get("/api/habits/marks").status_code == 401
    assert client.post(url, json=payload).status_code == 401
