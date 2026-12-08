from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from admin_setup import create_account
from diary.app import create_app
from diary.infrastructure.database import database_engine, migrate
from test_access import ORIGIN, PASSWORD, login
from test_entries import diary


URL = "/api/activity/exercises"


def definition(name="Тестовое упражнение", kind="repetitions"):
    return {"operation_id": str(uuid4()), "name": name, "kind": kind}


def test_exercises_list_replays_export_and_do_not_create_daily_facts(diary):
    client, _ = diary
    empty = client.get(URL)
    assert empty.status_code == 200 and empty.headers["cache-control"] == "no-store"
    assert empty.json() == []
    expected = []
    for kind in ("repetitions", "time", "check"):
        # Names alone are not identities. Distinct creates can share a name.
        request = definition("  Тестовое упражнение  ", kind)
        created = client.post(URL, json=request)
        assert created.status_code == 200
        assert created.headers["cache-control"] == "no-store"
        receipt = created.json()
        assert receipt["replayed"] is False
        assert client.post(URL, json=request | {"name": request["name"].strip()}).json() == receipt | {
            "replayed": True,
        }
        changed = client.post(URL, json=request | {"name": "Другое упражнение"})
        assert changed.status_code == 409 and changed.json()["code"] == "operation_conflict"
        cross_action = client.post("/api/habits", json={
            "operation_id": request["operation_id"], "name": "Тестовое упражнение", "kind": "check",
        })
        assert cross_action.status_code == 409 and cross_action.json()["code"] == "operation_conflict"
        expected.append({"name": "Тестовое упражнение", "kind": kind, "id": receipt["result_id"],
                         "revision": 1, "created_at": receipt["completed_at"]})
    expected.sort(key=lambda item: (item["created_at"], item["id"]))
    assert client.get(URL).json() == expected
    export = client.get("/api/export").json()
    assert export["schema_version"] == 16 and export["exercises"] == expected
    assert export["habits"] == export["habit_marks"] == export["walk_marks"] == []
    assert "operation_id" not in str(export["exercises"])


@pytest.mark.parametrize("change", [
    {"name": " \t\n "}, {"name": "Я" * 121}, {"name": 1}, {"kind": "weight"}, {"kind": 1},
    {"operation_id": "not-a-uuid"}, {"minutes": 10}, {"repetitions": 10}, {"sets": 3},
])
def test_exercise_rejects_invalid_or_unrelated_fields(diary, change):
    client, _ = diary
    response = client.post(URL, json=definition() | change)
    assert response.status_code == 422
    assert client.get(URL).json() == []


def test_exercise_endpoints_require_session_and_exact_write_protection(diary):
    client, _ = diary
    assert client.post(URL, json=definition(), headers={"Origin": "https://other.invalid"}).status_code == 403
    assert client.post(URL, json=definition(), headers={"X-CSRF-Token": "invalid"}).status_code == 403
    assert client.get(URL).json() == []
    client.cookies.clear()
    response = client.get(URL)
    assert response.status_code == 401 and response.headers["cache-control"] == "no-store"
    assert client.post(URL, json=definition()).status_code == 401


def test_concurrent_exact_exercise_retry_creates_one_definition(diary):
    client, _ = diary
    payload = definition()
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [r.json() for r in pool.map(lambda _: client.post(URL, json=payload), range(2))]
    assert sorted(result["replayed"] for result in results) == [False, True]
    assert len({result["result_id"] for result in results}) == 1
    assert len(client.get(URL).json()) == 1


def test_exercise_migration_preserves_existing_activity_and_receipts(tmp_path):
    database = tmp_path / "prior.sqlite3"
    engine = database_engine(database)
    cfg = Config()
    cfg.set_main_option("script_location", str(Path("migrations").resolve()))
    with engine.begin() as connection:
        cfg.attributes["connection"] = connection
        command.upgrade(cfg, "027_walk_mark")
    engine.dispose()
    create_account(database, "owner", PASSWORD)
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        login(client)
        csrf = client.get("/api/auth/csrf").json()["csrf_token"]
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": csrf})
        day = "2001-01-02"
        walk_url = "/api/activity/walk"
        payload = {"operation_id": str(uuid4()), "day": day, "walked": True, "expected_revision": 0}
        saved = client.put(walk_url, json=payload)
        assert saved.status_code == 200
        # The prior-version fixture really lacks the new table before upgrade.
        engine = database_engine(database)
        with engine.connect() as connection:
            from sqlalchemy import inspect
            assert not inspect(connection).has_table("exercise")
        engine.dispose()
        migrate(database)
        migrate(database)
        assert client.get(URL).json() == []
        assert client.get(walk_url, params={"day": day}).json() == {"day": day, "walked": True, "revision": 1}
        assert client.put(walk_url, json=payload).json() == saved.json() | {"replayed": True}
        assert client.post(URL, json=definition("Подъём", "check")).status_code == 200
        export = client.get("/api/export").json()
        assert export["walk_marks"][0]["id"] == saved.json()["result_id"]
        assert export["exercises"][0]["name"] == "Подъём"
