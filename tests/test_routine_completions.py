from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from diary.app import create_app
from test_access import ORIGIN
from test_entries import diary
from test_routines import EXERCISES, URL, create_exercise

PATH = "/api/activity/routine-completions"


def make_routine(client):
    time_id = create_exercise(client, "time")["result_id"]
    check_id = create_exercise(client, "check")["result_id"]
    items = [
        {"exercise_id": time_id, "planned_count": 30},
        {"exercise_id": check_id},
        {"exercise_id": time_id, "planned_count": 45},
    ]
    reply = client.post(URL, json={"operation_id": str(uuid4()), "name": "Утро", "items": items})
    assert reply.status_code == 200
    return reply.json()["result_id"], time_id, check_id


def request(routine_id, **updates):
    return {"operation_id": str(uuid4()), "routine_id": routine_id, "day": "2026-10-19"} | updates


def test_completion_freezes_plan_and_names_without_marking_habits(diary):
    client, _ = diary
    routine_id, time_id, check_id = make_routine(client)
    habit = client.post("/api/habits", json={
        "operation_id": str(uuid4()), "name": "Утро", "kind": "check",
    })
    assert habit.status_code == 200
    payload = request(routine_id)
    first = client.post(PATH, json=payload)
    assert first.status_code == 200 and first.headers["cache-control"] == "no-store"
    accepted = first.json()
    assert accepted["action"] == "complete_routine" and not accepted["replayed"]
    assert client.put(f"{EXERCISES}/{time_id}/name", json={
        "operation_id": str(uuid4()), "name": "Новое название", "expected_revision": 1,
    }).status_code == 200
    retry = client.post(PATH, json=payload | {"routine_id": routine_id.upper(), "minutes": None})
    assert retry.json() == accepted | {"replayed": True}
    assert client.post(PATH, json=payload | {"minutes": 10}).json()["code"] == "operation_conflict"
    duplicate = client.post(PATH, json=request(routine_id, minutes=10))
    assert duplicate.status_code == 409 and duplicate.json()["code"] == "routine_already_completed"
    following = client.post(PATH, json=request(routine_id, day="2026-10-20", minutes=7))
    assert following.status_code == 200
    export = client.get("/api/export").json()
    old, new = export["routine_completions"]
    assert old == {
        "id": accepted["result_id"], "day": "2026-10-19", "minutes": None, "habit_id": None, "created_at": accepted["completed_at"],
        "snapshot": {"routine_id": routine_id, "name": "Утро", "items": [
            {"exercise_id": time_id, "name": "Тестовое упражнение: time", "kind": "time", "planned_count": 30},
            {"exercise_id": check_id, "name": "Тестовое упражнение: check", "kind": "check", "planned_count": None},
            {"exercise_id": time_id, "name": "Тестовое упражнение: time", "kind": "time", "planned_count": 45},
        ]},
    }
    assert new["minutes"] == 7 and new["snapshot"]["items"][0]["name"] == "Новое название"
    assert export["habit_marks"] == export["walk_marks"] == [] and len(export["habits"]) == 1


@pytest.mark.parametrize("change", [{"minutes": True}, {"minutes": 0}, {"minutes": 2.5},
                                    {"minutes": "5"}, {"minutes": 1441}, {"day": "2026-02-31"}])
def test_bad_inputs_never_consume_operation(diary, change):
    client, _ = diary
    routine_id, _, _ = make_routine(client)
    payload = request(routine_id)
    assert client.post(PATH, json=payload | change).status_code == 422
    assert client.get("/api/export").json()["routine_completions"] == []
    assert client.post(PATH, json=payload).status_code == 200


def test_moscow_midnight_and_private_writes(diary, monkeypatch):
    original, database = diary
    now = datetime(2026, 10, 19, 21, tzinfo=timezone.utc)
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: int(now.timestamp() * 1000))
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        client.cookies.update(original.cookies)
        client.headers.update(original.headers)
        routine_id, _, _ = make_routine(client)
        second_id, _, _ = make_routine(client)
        payload = request(routine_id, day="2026-10-21")
        future = client.post(PATH, json=payload)
        assert future.status_code == 422 and future.json()["field"] == "day"
        assert client.post(PATH, json=payload | {"day": "2026-10-20"}, headers={"Origin": "https://invalid.test"}).status_code == 403
        assert client.post(PATH, json=payload | {"day": "2026-10-20"}, headers={"X-CSRF-Token": "invalid"}).status_code == 403
        assert client.post(PATH, json=request(str(uuid4()), day="2026-10-20")).status_code == 404
        assert client.post(PATH, json=payload | {"day": "2026-10-20"}).status_code == 200
        assert client.post(PATH, json=request(second_id, day="2026-10-20")).status_code == 200
        assert len(client.get("/api/export").json()["routine_completions"]) == 2
        client.cookies.clear()
        response = client.post(PATH, json=payload)
        assert response.status_code == 401 and response.headers["cache-control"] == "no-store"


def test_competing_requests_and_rollback_on_receipt_failure(diary, monkeypatch):
    client, _ = diary
    routine_id, _, _ = make_routine(client)
    payload = request(routine_id, minutes=8)

    def fail(_self, _receipt):
        raise OperationalError("synthetic receipt error", {}, Exception())

    with monkeypatch.context() as patch:
        patch.setattr("diary.infrastructure.routines.SqliteReceipts.add", fail)
        assert client.post(PATH, json=payload).status_code == 503
    assert client.get("/api/export").json()["routine_completions"] == []
    competitor = request(routine_id, minutes=11)
    with ThreadPoolExecutor(max_workers=2) as workers:
        outcomes = list(workers.map(lambda item: client.post(PATH, json=item), [payload, competitor]))
    assert sorted(response.status_code for response in outcomes) == [200, 409]
    winner = next(i for i, response in enumerate(outcomes) if response.status_code == 200)
    replayed = client.post(PATH, json=[payload, competitor][winner])
    assert replayed.json() == outcomes[winner].json() | {"replayed": True}
    completed, = client.get("/api/export").json()["routine_completions"]
    assert completed["minutes"] == [8, 11][winner]


def test_migration_keeps_saved_templates_and_legacy_receipts(tmp_path):
    from pathlib import Path

    from alembic import command
    from alembic.config import Config
    from sqlalchemy import inspect

    from admin_setup import create_account
    from diary.infrastructure.database import database_engine, migrate
    from test_access import PASSWORD, login

    database = tmp_path / "v17.sqlite3"
    engine = database_engine(database)
    cfg = Config()
    cfg.set_main_option("script_location", str(Path("migrations").resolve()))
    with engine.begin() as connection:
        cfg.attributes["connection"] = connection
        command.upgrade(cfg, "029_routine_catalog")
        assert not inspect(connection).has_table("routine_completion")
    engine.dispose()
    create_account(database, "owner", PASSWORD)
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        login(client)
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": client.get("/api/auth/csrf").json()["csrf_token"]})
        exercise = create_exercise(client, "time")
        payload = {
            "operation_id": str(uuid4()), "name": "До обновления",
            "items": [{"exercise_id": exercise["result_id"], "planned_count": 45}],
        }
        created = client.post(URL, json=payload)
        assert created.status_code == 200
        definitions = client.get(URL).json()
        migrate(database)
        migrate(database)
        assert client.get(URL).json() == definitions
        assert client.post(URL, json=payload).json() == created.json() | {"replayed": True}
        assert client.get("/api/export").json()["routine_completions"] == []
        completed = client.post(PATH, json=request(created.json()["result_id"]))
        assert completed.status_code == 200
        saved, = client.get("/api/export").json()["routine_completions"]
        assert saved["snapshot"]["name"] == "До обновления"
        assert saved["snapshot"]["items"][0]["planned_count"] == 45
