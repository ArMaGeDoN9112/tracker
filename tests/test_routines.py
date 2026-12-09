from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import inspect

from admin_setup import create_account
from diary.app import create_app
from diary.infrastructure.database import database_engine, migrate
from test_access import ORIGIN, PASSWORD, login
from test_entries import diary


URL = "/api/activity/routines"
EXERCISES = "/api/activity/exercises"


def create_exercise(client, kind):
    response = client.post(EXERCISES, json={
        "operation_id": str(uuid4()), "name": f"Тестовое упражнение: {kind}", "kind": kind,
    })
    assert response.status_code == 200
    return response.json()


def test_routine_order_preserved_and_exports_definitions_without_marks(diary):
    client, _ = diary
    assert client.get(URL).json() == []
    ids = {kind: create_exercise(client, kind)["result_id"] for kind in ("time", "repetitions", "check")}
    items = [
        {"exercise_id": ids["repetitions"], "planned_count": 12},
        {"exercise_id": ids["check"], "planned_count": None},
        {"exercise_id": ids["time"], "planned_count": 30},
        {"exercise_id": ids["repetitions"], "planned_count": 6},
    ]
    payload = {"operation_id": str(uuid4()), "name": "  Тестовый комплекс  ", "items": items}
    response = client.post(URL, json=payload)
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    receipt = response.json()
    assert receipt["action"] == "create_routine" and receipt["replayed"] is False
    same = {**payload, "name": "Тестовый комплекс", "items": [items[0], {"exercise_id": ids["check"]}, *items[2:]]}
    assert client.post(URL, json=same).json() == receipt | {"replayed": True}
    assert client.post(URL, json=payload | {"items": items[::-1]}).status_code == 409
    expected = [{"name": "Тестовый комплекс", "items": items, "id": receipt["result_id"],
                 "revision": 1, "created_at": receipt["completed_at"]}]
    result = client.get(URL)
    assert result.headers["cache-control"] == "no-store" and result.json() == expected
    export = client.get("/api/export").json()
    assert export["schema_version"] == 17 and export["routines"] == expected
    assert export["habits"] == export["habit_marks"] == export["walk_marks"] == []
    assert len(export["exercises"]) == 3 and "operation_id" not in str(export["routines"])


@pytest.mark.parametrize(("change", "code"), [
    ("empty", 422), ("oversize", 422), ("check_count", 422), ("named_unit", 422),
    ("zero", 422), ("fraction", 422), ("boolean", 422), ("missing_id", 404), ("bad_id", 422),
])
def test_bad_routine_does_not_save_partial_data_or_consume_operation(diary, change, code):
    client, _ = diary
    check_id = create_exercise(client, "check")["result_id"]
    time_id = create_exercise(client, "time")["result_id"]
    valid = {"exercise_id": time_id, "planned_count": 25}
    items = {
        "empty": [], "oversize": [valid] * 101,
        "check_count": [valid, {"exercise_id": check_id, "planned_count": 1}],
        "named_unit": [valid | {"unit": "minutes"}], "zero": [valid | {"planned_count": 0}],
        "fraction": [valid | {"planned_count": 1.5}], "boolean": [valid | {"planned_count": True}],
        "missing_id": [valid, {"exercise_id": str(uuid4())}], "bad_id": [{"exercise_id": "not-a-uuid"}],
    }[change]
    payload = {"operation_id": str(uuid4()), "name": "Тест", "items": items}
    assert client.post(URL, json=payload).status_code == code
    assert client.get(URL).json() == []
    assert client.post(URL, json=payload | {"items": [valid]}).status_code == 200


def test_routine_auth_and_exact_concurrent_retry(diary):
    client, _ = diary
    exercise = create_exercise(client, "time")
    req = {"operation_id": str(uuid4()), "name": "Комплекс", "items": [{"exercise_id": exercise["result_id"]}]}
    assert client.post(URL, json=req, headers={"Origin": "https://other.invalid"}).status_code == 403
    assert client.post(URL, json=req, headers={"X-CSRF-Token": "invalid"}).status_code == 403
    assert client.post(URL, json=req | {"operation_id": exercise["operation_id"]}).status_code == 409
    with ThreadPoolExecutor(max_workers=2) as workers:
        responses = list(workers.map(lambda _: client.post(URL, json=req), range(2)))
    assert all(r.status_code == 200 for r in responses)
    assert sorted(r.json()["replayed"] for r in responses) == [False, True]
    assert len(client.get(URL).json()) == 1
    client.cookies.clear()
    response = client.get(URL)
    assert response.status_code == 401 and response.headers["cache-control"] == "no-store"
    assert client.post(URL, json=req).status_code == 401


def test_routine_migration_preserves_existing_exercises_and_receipts(tmp_path):
    database = tmp_path / "v16.sqlite3"
    engine = database_engine(database)
    cfg = Config()
    cfg.set_main_option("script_location", str(Path("migrations").resolve()))
    with engine.begin() as connection:
        cfg.attributes["connection"] = connection
        command.upgrade(cfg, "028_exercise_catalog")
        assert not inspect(connection).has_table("routine")
    engine.dispose()
    create_account(database, "owner", PASSWORD)
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        login(client)
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": client.get("/api/auth/csrf").json()["csrf_token"]})
        payload = {"operation_id": str(uuid4()), "name": "Старое упражнение", "kind": "time"}
        saved = client.post(EXERCISES, json=payload)
        assert saved.status_code == 200
        before = client.get(EXERCISES).json()
        migrate(database)
        migrate(database)
        assert client.get(EXERCISES).json() == before
        assert client.post(EXERCISES, json=payload).json() == saved.json() | {"replayed": True}
        assert client.get(URL).json() == []
        assert client.post(URL, json={
            "operation_id": str(uuid4()), "name": "Новый комплекс",
            "items": [{"exercise_id": saved.json()["result_id"], "planned_count": 12}],
        }).status_code == 200


def test_snapshot_is_ordered_and_does_not_follow_catalog_renames(diary):
    from pydantic import ValidationError

    from diary.infrastructure.routines import routine_uow

    client, database = diary
    a = create_exercise(client, "time")["result_id"]
    b = create_exercise(client, "check")["result_id"]
    request = {
        "operation_id": str(uuid4()), "name": "Утренняя зарядка", "items": [
            {"exercise_id": a, "planned_count": 40},
            {"exercise_id": b},
            {"exercise_id": a, "planned_count": 20},
        ],
    }
    created = client.post(URL, json=request)
    assert created.status_code == 200
    ident = created.json()["result_id"]
    engine = database_engine(database)
    try:
        with routine_uow(engine) as uow:
            snapshot = uow.routines.snapshot(ident)
            assert uow.routines.snapshot(str(uuid4())) is None
        assert snapshot is not None
        assert snapshot.name == "Утренняя зарядка"
        assert [(i.exercise_id, i.name, i.kind.value, i.planned_count) for i in snapshot.items] == [
            (a, "Тестовое упражнение: time", "time", 40),
            (b, "Тестовое упражнение: check", "check", None),
            (a, "Тестовое упражнение: time", "time", 20),
        ]
        with pytest.raises(ValidationError, match="frozen_instance"):
            setattr(snapshot.items[0], "name", "Не должно измениться")
        with pytest.raises(ValidationError, match="frozen_instance"):
            setattr(snapshot, "items", ())
        raw = snapshot.model_dump_json()
        renamed = client.put(f"{EXERCISES}/{a}/name", json={
            "operation_id": str(uuid4()), "name": "Новое название", "expected_revision": 1,
        })
        assert renamed.status_code == 200
        with routine_uow(engine) as uow:
            newer = uow.routines.snapshot(ident)
        assert newer is not None
        assert [i.name for i in newer.items] == [
            "Новое название", "Тестовое упражнение: check", "Новое название",
        ]
        assert snapshot.model_dump_json() == raw
        assert type(snapshot).model_validate_json(raw) == snapshot
    finally:
        engine.dispose()
