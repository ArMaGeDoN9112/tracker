import json
import os
import subprocess
import sys
import fcntl
import pytest
from sqlalchemy import column, delete, table, update
from datetime import datetime, timezone
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from uuid import uuid4
from pathlib import Path

from fastapi.testclient import TestClient

from diary.app import create_app
from test_access import ORIGIN, login
from test_entries import diary, entry
from test_basal import schedule
from test_temporary_basal import temporary
from test_export import nutrition_history


def points(env):
    return json.loads(subprocess.run(["restic", "snapshots", "--json"], env=env, check=True, capture_output=True, text=True).stdout)


def command(database, *args, env=None, ok=True):
    result = subprocess.run([sys.executable, "-m", "diary.backup", "--database", str(database), *args],
                            env=env, capture_output=True, text=True)
    assert (result.returncode == 0) == ok, result.stdout + result.stderr
    return result


def repository(tmp_path):
    password = tmp_path / "password"
    password.write_text("synthetic-restic-password")
    config = tmp_path / "config.env"
    config.write_text("DIARY_ORIGIN=https://diary.test\n")
    env = {**os.environ, "RESTIC_REPOSITORY": str(tmp_path / "repository"),
           "RESTIC_PASSWORD_FILE": str(password), "DIARY_RECOVERY_CONFIG": str(config),
           "DIARY_RELEASE": "synthetic-release"}
    subprocess.run(["restic", "init"], env=env, check=True, capture_output=True)
    return env


def test_encrypted_point_restores_snapshot_and_revokes_sessions(diary, tmp_path):
    client, database = diary
    nutrition_history(client)
    book = {"operation_id": str(uuid4()), "title": "Вымышленная книга", "author": "Тестовый автор",
            "status": "finished", "total_pages": 200}
    saved_book = client.post("/api/books", json=book)
    assert saved_book.status_code == 200
    book_status_url = f"/api/books/{saved_book.json()['result_id']}/status"
    book_status = {"operation_id": str(uuid4()), "status": "paused", "expected_revision": 1}
    assert client.put(book_status_url, json=book_status).status_code == 200
    reading = {"operation_id": str(uuid4()), "book_id": saved_book.json()["result_id"],
               "day": client.get("/api/reading").json()["day"], "pages": 15}
    reading_response = client.post("/api/reading", json=reading)
    assert reading_response.status_code == 200
    reading_url = f"/api/reading/{reading_response.json()['result_id']}"
    edit_reading = {"operation_id": str(uuid4()), "expected_revision": 1, "pages": 16}
    assert client.put(reading_url, json=edit_reading).status_code == 200
    removed = client.post("/api/reading", json=reading | {"operation_id": str(uuid4())}).json()["result_id"]
    remove = {"operation_id": str(uuid4()), "expected_revision": 1}
    removed_url = f"/api/reading/{removed}/delete"
    assert client.post(removed_url, json=remove).status_code == 200
    skip = {"operation_id": str(uuid4()), "day": "2000-01-01", "skipped": True, "expected_revision": 0}
    assert client.post("/api/reading/skip", json=skip).status_code == 200
    habit = {"operation_id": str(uuid4()), "name": "Прогулка", "kind": "check"}
    created = client.post("/api/habits", json=habit)
    assert created.status_code == 200
    marks_day = client.get("/api/habits/marks").json()["day"]
    lifecycle_path = f"/api/habits/{created.json()['result_id']}/lifecycle"
    next_day = client.get("/api/habits/lifecycle").json()["next_effective_day"]
    lifecycle = {"operation_id": str(uuid4()), "status": "paused", "effective_day": next_day, "expected_revision": 0}
    assert client.put(lifecycle_path, json=lifecycle).status_code == 200
    habit_marks_path = f"/api/habits/{created.json()['result_id']}/marks"
    mark = {"operation_id": str(uuid4()), "day": marks_day, "status": "not_done", "expected_revision": 0}
    assert client.post(habit_marks_path, json=mark).status_code == 200
    cleared_habit = client.post("/api/habits", json=habit | {
        "operation_id": str(uuid4()), "name": "Зарядка",
    }).json()["result_id"]
    cleared_path = f"/api/habits/{cleared_habit}/marks"
    assert client.post(cleared_path, json=mark | {"operation_id": str(uuid4())}).status_code == 200
    assert client.post(cleared_path, json=mark | {
        "operation_id": str(uuid4()), "status": None, "expected_revision": 1,
    }).status_code == 200
    quantity_habit = client.post("/api/habits", json={
        "operation_id": str(uuid4()), "name": "Чтение", "kind": "quantity", "unit": "страниц",
    }).json()["result_id"]
    saved_quantity = client.post(f"/api/habits/{quantity_habit}/quantities", json={
        "operation_id": str(uuid4()), "day": marks_day, "amount": "12",
    })
    assert saved_quantity.status_code == 200
    habit_metadata_path = f"/api/habits/{quantity_habit}/metadata"
    habit_metadata = {"operation_id": str(uuid4()), "expected_revision": 1,
                      "name": "Чтение утром", "description": "Сохранённая подпись"}
    assert client.put(habit_metadata_path, json=habit_metadata).status_code == 200
    quantity_id = saved_quantity.json()["result_id"]
    assert client.put(f"/api/habits/{quantity_habit}/quantities/{quantity_id}", json={
        "operation_id": str(uuid4()), "expected_revision": 1, "amount": "14",
    }).status_code == 200
    unused_quantity = client.post(f"/api/habits/{quantity_habit}/quantities", json={
        "operation_id": str(uuid4()), "day": marks_day, "amount": "7",
    }).json()["result_id"]
    assert client.post(f"/api/habits/{quantity_habit}/quantities/{unused_quantity}/delete", json={
        "operation_id": str(uuid4()), "expected_revision": 1,
    }).status_code == 200
    client.post("/api/entries", json=entry(comment="Снимок 😀"))
    assert client.post("/api/basal-schedules", json=schedule()).status_code == 200
    assert client.post("/api/temporary-basals", json=temporary()).status_code == 200
    deleted = client.post("/api/entries", json=entry(comment="Удалено", glucose=None)).json()["result_id"]
    client.post(f"/api/entries/{deleted}/delete", json={"operation_id": str(uuid4()), "expected_revision": 1})
    walk_path = "/api/activity/walk"
    walked = {"operation_id": str(uuid4()), "day": "2000-01-02", "walked": True, "expected_revision": 0}
    removed_walk = walked | {"operation_id": str(uuid4()), "day": "2000-01-03"}
    assert client.put(walk_path, json=walked).status_code == 200
    assert client.put(walk_path, json=removed_walk).status_code == 200
    clear_walk = removed_walk | {"operation_id": str(uuid4()), "walked": False, "expected_revision": 1}
    assert client.put(walk_path, json=clear_walk).status_code == 200
    exercise_url = "/api/activity/exercises"
    exercise = {"operation_id": str(uuid4()), "name": "Тестовая планка", "kind": "time"}
    first = client.post(exercise_url, json=exercise)
    second = client.post(exercise_url, json=exercise | {
        "operation_id": str(uuid4()), "name": "Тестовая отметка", "kind": "check",
    })
    assert first.status_code == second.status_code == 200
    rename_path = f"{exercise_url}/{first.json()['result_id']}/name"
    rename = {"operation_id": str(uuid4()), "name": "Планка до снимка", "expected_revision": 1}
    renamed = client.put(rename_path, json=rename)
    assert renamed.status_code == 200 and renamed.json()["revision"] == 2
    routine_url = "/api/activity/routines"
    items = [
        {"exercise_id": second.json()["result_id"], "planned_count": None},
        {"exercise_id": first.json()["result_id"], "planned_count": 30},
        {"exercise_id": first.json()["result_id"], "planned_count": 45},
    ]
    routine = {"operation_id": str(uuid4()), "name": "Тестовый комплекс", "items": items}
    definition = client.post(routine_url, json=routine)
    assert definition.status_code == 200
    completion_url = "/api/activity/routine-completions"
    linked_habit_response = client.post("/api/habits", json=habit | {
        "operation_id": str(uuid4()), "name": "Связанный комплекс",
    })
    assert linked_habit_response.status_code == 200
    linked_habit = linked_habit_response.json()["result_id"]
    completion = {"operation_id": str(uuid4()), "day": marks_day, "minutes": 9,
                  "routine_id": definition.json()["result_id"], "habit_id": linked_habit}
    mistake = completion | {"operation_id": str(uuid4())}
    accepted_mistake = client.post(completion_url, json=mistake)
    assert accepted_mistake.status_code == 200
    cancel_url = f"{completion_url}/cancel"
    cancel = {"operation_id": str(uuid4()), "completion_id": accepted_mistake.json()["result_id"],
              "expected_revision": 1}
    cancelled = client.post(cancel_url, json=cancel)
    assert cancelled.status_code == 200
    accepted_completion = client.post(completion_url, json=completion)
    assert accepted_completion.status_code == 200
    minutes_path = f"{completion_url}/{accepted_completion.json()['result_id']}/minutes"
    minutes_edit = {"operation_id": str(uuid4()), "expected_revision": 1, "minutes": 17}
    edited = client.put(minutes_path, json=minutes_edit)
    assert edited.status_code == 200 and edited.json()["revision"] == 2
    routine_day_path = f"{routine_url}/{definition.json()['result_id']}/completion"
    expected_completion = client.get(routine_day_path, params={"day": marks_day}).json()
    assert expected_completion["completion"]["minutes"] == 17 and expected_completion["completion"]["revision"] == 2
    assert expected_completion["completion"]["snapshot"]["items"] == [
        items[0] | {"name": "Тестовая отметка", "kind": "check"},
        items[1] | {"name": "Планка до снимка", "kind": "time"},
        items[2] | {"name": "Планка до снимка", "kind": "time"},
    ]
    routine_name_path = f"{routine_url}/{definition.json()['result_id']}/name"
    rename_routine = {"operation_id": str(uuid4()), "name": "Комплекс для восстановления", "expected_revision": 1}
    routine_renamed = client.put(routine_name_path, json=rename_routine)
    assert routine_renamed.status_code == 200 and routine_renamed.json()["revision"] == 2
    # Remove only the 30-second position; the other occurrence stays in the template.
    current_items = [items[0], items[2]]
    changed = client.put(f"{routine_url}/{definition.json()['result_id']}/items", json={
        "operation_id": str(uuid4()), "expected_revision": 2, "items": current_items,
    })
    assert changed.status_code == 200 and changed.json()["revision"] == 3
    assert client.get(routine_day_path, params={"day": marks_day}).json() == expected_completion
    expected = client.get("/api/export").json()
    assert {row["kind"] for row in expected["exercises"]} == {"time", "check"}
    assert expected["routines"][0]["items"] == current_items
    assert expected["routines"][0]["name"] == rename_routine["name"]
    assert [row["day"] for row in expected["walk_marks"]] == ["2000-01-02"]
    recorded, = expected["routine_completions"]
    assert recorded["minutes"] == 17
    assert recorded["snapshot"] == expected_completion["completion"]["snapshot"]
    assert recorded["snapshot"]["name"] == routine["name"]
    assert recorded["habit_id"] == linked_habit
    assert not any(row["habit_id"] == linked_habit for row in expected["habit_marks"])
    expected_marks = client.get("/api/habits/marks", params={"day": marks_day}).json()
    linked_mark, = [row for row in expected_marks["marks"] if row["habit_id"] == linked_habit]
    assert linked_mark["id"] == accepted_completion.json()["result_id"] and linked_mark["status"] == "done"
    assert linked_mark["source"] == "routine_completion" and linked_mark["completion_id"] == recorded["id"]
    summary = client.get("/api/glucose-summary?period=week&end=2026-10-19").json()
    day = client.get("/api/day?day=2026-10-19").json()
    nutrition_days = [client.get(f"/api/nutrition-day?day=2026-10-{day}").json() for day in [19, 20]]
    nutrition_summary = client.get("/api/nutrition-summary?period=week&end=2026-10-20").json()
    env = repository(tmp_path)
    command(database, "backup", env=env)
    assert client.post(completion_url, json=completion | {
        "operation_id": str(uuid4()), "day": "2000-01-03", "habit_id": None,
    }).status_code == 200
    after_backup_edit = {"operation_id": str(uuid4()), "expected_revision": 2, "minutes": None}
    assert client.put(minutes_path, json=after_backup_edit).json()["revision"] == 3
    assert client.put(routine_name_path, json=rename_routine | {
        "operation_id": str(uuid4()), "name": "Название после копии", "expected_revision": 3,
    }).json()["revision"] == 4
    assert client.put(walk_path, json=walked | {
        "operation_id": str(uuid4()), "walked": False, "expected_revision": 1,
    }).status_code == 200
    assert client.post(exercise_url, json=exercise | {
        "operation_id": str(uuid4()), "name": "Создано после снимка",
    }).status_code == 200
    assert client.put(rename_path, json=rename | {
        "operation_id": str(uuid4()), "name": "Планка после снимка", "expected_revision": 2,
    }).status_code == 200
    assert client.post(routine_url, json=routine | {
        "operation_id": str(uuid4()), "name": "Комплекс после снимка", "items": items[::-1],
    }).status_code == 200
    client.post("/api/entries", json=entry(comment="Позже"))
    from test_water import water
    assert client.post("/api/water", json=water()).status_code == 200
    destination = tmp_path / "recovered"
    command(database, "restore", "--snapshot", "latest", "--target", str(destination), env=env)
    with TestClient(create_app(destination / "diary.sqlite3", ORIGIN), base_url=ORIGIN) as restored:
        restored.cookies.update(client.cookies)
        assert restored.get("/api/auth/session").status_code == 401
        restored.cookies.clear()
        login(restored)
        actual = restored.get("/api/export").json()
        actual.pop("exported_at")
        expected.pop("exported_at")
        assert actual == expected
        assert restored.get(exercise_url).json() == expected["exercises"]
        restored_marks = restored.get(f"/api/habits/marks?day={marks_day}").json()
        assert restored_marks == expected_marks
        assert restored.get(f"/api/habits/quantities?day={marks_day}").json()["quantities"] == [
            {key: value for key, value in item.items() if key != "deleted_at"} | {"revision": 2}
            for item in expected["habit_quantities"] if item["deleted_at"] is None
        ]
        assert next(item for item in actual["habit_quantities"] if item["id"] == unused_quantity)["deleted_at"]
        assert restored_marks["cleared_marks"] == [{"habit_id": cleared_habit, "revision": 2}]
        restored.headers.update({"Origin": ORIGIN, "X-CSRF-Token": restored.get("/api/auth/csrf").json()["csrf_token"]})
        assert restored.get(routine_url).json() == expected["routines"]
        assert restored.get(routine_day_path, params={"day": marks_day}).json() == expected_completion
        assert restored.put(routine_name_path, json=rename_routine).json() == (
            routine_renamed.json() | {"replayed": True}
        )
        assert restored.get(routine_url).json() == expected["routines"]
        completion_replay = restored.post(completion_url, json=completion)
        assert completion_replay.status_code == 200
        assert completion_replay.json() == accepted_completion.json() | {"replayed": True}
        assert restored.put(minutes_path, json=minutes_edit).json() == edited.json() | {"replayed": True}
        assert restored.get(routine_day_path, params={"day": marks_day}).json() == expected_completion
        assert restored.post(cancel_url, json=cancel).json() == cancelled.json() | {"replayed": True}
        assert restored.post(completion_url, json=mistake).json() == accepted_mistake.json() | {"replayed": True}
        assert restored.get(f"/api/habits/marks?day={marks_day}").json() == expected_marks
        routine_replay = restored.post(routine_url, json=routine)
        assert routine_replay.status_code == 200 and routine_replay.json()["replayed"] is True
        exercise_replay = restored.post(exercise_url, json=exercise)
        assert exercise_replay.status_code == 200 and exercise_replay.json()["replayed"] is True
        rename_replay = restored.put(rename_path, json=rename)
        assert rename_replay.status_code == 200 and rename_replay.json() == renamed.json() | {"replayed": True}
        assert restored.get(walk_path, params={"day": walked["day"]}).json() == {
            "day": walked["day"], "walked": True, "revision": 1,
        }
        assert restored.get(walk_path, params={"day": clear_walk["day"]}).json() == {
            "day": clear_walk["day"], "walked": False, "revision": 2,
        }
        assert restored.put(walk_path, json=walked).json()["replayed"] is True
        assert restored.put(walk_path, json=clear_walk).json()["replayed"] is True
        replay = restored.post(habit_marks_path, json=mark)
        assert replay.status_code == 200
        assert replay.json()["replayed"] is True
        assert restored.put(lifecycle_path, json=lifecycle).json()["replayed"] is True
        assert restored.get("/api/habits").json() == [
            item | {"revision": 2 if item["id"] == quantity_habit else 1} for item in expected["habits"]
        ]
        assert restored.put(habit_metadata_path, json=habit_metadata).json()["replayed"] is True
        assert restored.put(habit_metadata_path, json=habit_metadata | {
            "operation_id": str(uuid4()),
        }).json()["code"] == "revision_conflict"
        assert restored.get("/api/books").json() == [item | {"revision": 2} for item in expected["books"]]
        assert restored.put(book_status_url, json=book_status).json()["replayed"] is True
        assert restored.post("/api/books", json=book).json()["replayed"] is True
        assert restored.get(f"/api/reading?day={reading['day']}").json()["entries"] == [
            {key: value for key, value in item.items() if key != "deleted_at"} | {"revision": 2}
            for item in expected["reading_entries"] if item["deleted_at"] is None
        ]
        assert restored.put(reading_url, json=edit_reading).json()["replayed"] is True
        assert restored.post(removed_url, json=remove).json()["replayed"] is True
        assert restored.get("/api/reading?day=2000-01-01").json()["status"] == "not_done"
        assert restored.post("/api/reading/skip", json=skip).json()["replayed"] is True
        assert next(item for item in actual["reading_entries"] if item["id"] == removed)["deleted_at"]
        assert restored.post("/api/reading", json=reading).json()["replayed"] is True
        assert restored.get("/api/glucose-summary?period=week&end=2026-10-19").json() == summary
        assert restored.get("/api/day?day=2026-10-19").json() == day
        assert [restored.get(f"/api/nutrition-day?day=2026-10-{day}").json() for day in [19, 20]] == nutrition_days
        assert restored.get("/api/nutrition-summary?period=week&end=2026-10-20").json() == nutrition_summary
        assert restored.get("/api/water-settings").json() == {"volumes_ml": [330, 125], "revision": 2}
    assert (destination / "recovery.env").read_text() == "DIARY_ORIGIN=https://diary.test\n"
    manifest = json.loads((destination / "manifest.json").read_text())
    assert manifest["release"] == "synthetic-release"
    assert manifest["schema_version"] == "032_routine_completion_cancel"
    assert "uv.lock" in manifest["files"]
    assert len(client.get("/api/export").json()["entries"]) == 3
    assert len(client.get("/api/export").json()["water"]) == 3
    command(database, "verify", env=env)
    status = client.get("/api/backup-status").json()
    assert status["last_external_success"] is None
    assert status["last_local_success"] is not None
    assert status["last_verification"] is not None
    assert status["overdue"] is True
    assert status["error"] is None
    failed = {**env, "RESTIC_REPOSITORY": str(tmp_path / "missing")}
    command(database, "verify", env=failed, ok=False)
    status_after = client.get("/api/backup-status").json()
    assert status_after["last_verification"] == status["last_verification"]
    assert status_after["verification_error"] is not None
    command(database, "restore", "--snapshot", "latest", "--target", str(destination), env=env, ok=False)
    assert len(client.get("/api/export").json()["entries"]) == 3


def test_seven_successful_moscow_days_repeat_gaps_hosts_and_manual(diary, tmp_path):
    _, database = diary
    env = repository(tmp_path)
    command(database, "backup", "--kind", "manual", "--at", "2026-09-01T00:00:00+03:00", env=env)
    for day in [1, 2, 3, 5, 6, 7, 8, 9]:
        command(database, "backup", "--at", f"2026-10-{day:02d}T03:00:00+03:00",
                env={**env, "HOSTNAME": f"host-{day}", "DIARY_RELEASE": f"release-{day}"})
    command(database, "backup", "--at", "2026-10-09T22:30:00Z", env=env)  # October 10 Moscow
    command(database, "backup", "--at", "2026-10-10T02:00:00+03:00", env=env)
    remaining = points(env)
    daily = [point for point in remaining if "daily" in point["tags"]]
    assert len(daily) == 7
    assert {point["hostname"] for point in daily} == {"diary"}
    assert sorted(datetime.fromisoformat(point["time"]).day for point in daily) == [3, 5, 6, 7, 8, 9, 10]
    assert len([point for point in remaining if "manual" in point["tags"]]) == 1


def test_bad_credentials_and_unavailable_repository_preserve_old_points(diary, tmp_path):
    client, database = diary
    env = repository(tmp_path)
    command(database, "backup", env=env)
    before = points(env)
    bad_key = tmp_path / "bad-key"
    bad_key.write_text("wrong-synthetic-password")
    for changes in [{"RESTIC_PASSWORD_FILE": str(bad_key)}, {"RESTIC_REPOSITORY": str(tmp_path / "missing")}]:
        result = command(database, "backup", env={**env, **changes}, ok=False)
        assert "wrong-synthetic" not in result.stdout + result.stderr
        assert points(env) == before
        status = client.get("/api/backup-status").json()
        assert status["error"] is not None
        assert status["last_local_success"] is not None


def test_interrupted_upload_and_no_space_do_not_rotate(diary, tmp_path):
    client, database = diary
    env = repository(tmp_path)
    command(database, "backup", env=env)
    before = points(env)
    bin_path = tmp_path / "bin"
    bin_path.mkdir()
    wrapper = bin_path / "restic"
    real = subprocess.run(["which", "restic"], capture_output=True, text=True, check=True).stdout.strip()
    for code in [1, 130]:
        wrapper.write_text(f'#!/bin/sh\nif [ "$1" = "backup" ]; then\n echo "secret-repository-credential" >&2\n exit {code}\nfi\nexec {real} "$@"\n')
        wrapper.chmod(0o700)
        result = command(database, "backup", env={**env, "PATH": str(bin_path) + ":" + env["PATH"]}, ok=False)
        assert "secret-repository-credential" not in result.stdout + result.stderr
        assert points(env) == before
        assert "secret-repository-credential" not in client.get("/api/backup-status").text


def test_backup_while_writing_restores_a_consistent_point(diary, tmp_path):
    client, database = diary
    env = repository(tmp_path)
    from test_meals import meal
    def composition(number):
        return [{"id": str(uuid4()), "kind": "one_off", "name": f"Состав {number}", "carbohydrate": str(number)} for _ in range(2)]
    identifier = client.post("/api/meals", json=meal(composition(0))).json()["result_id"]
    stopped = Event()
    def write():
        count = 0
        while not stopped.is_set():
            assert client.post("/api/entries", json=entry(comment=f"История {count}")).status_code == 200
            assert client.put("/api/meals/" + identifier, json=meal(
                composition(count + 1), expected_revision=count + 1)).status_code == 200
            count += 1
        return count
    with ThreadPoolExecutor() as pool:
        writing = pool.submit(write)
        try:
            command(database, "backup", env=env)
        finally:
            stopped.set()
        total = writing.result()
    target = tmp_path / "restored"
    command(database, "restore", "--snapshot", "latest", "--target", str(target), env=env)
    with TestClient(create_app(target / "diary.sqlite3", ORIGIN), base_url=ORIGIN) as recovered:
        login(recovered)
        rows = recovered.get("/api/export").json()["entries"]
        assert 0 < len(rows) <= total
        assert {row["comment"] for row in rows} == {f"История {i}" for i in range(len(rows))}
        saved = recovered.get("/api/meals/" + identifier).json()
        number = saved["revision"] - 1
        assert len(saved["lines"]) == 2
        assert [line["name"] for line in saved["lines"]] == [f"Состав {number}"] * 2
        assert saved["totals"]["carbohydrate"]["value"] == f"{number * 2}.00"
    assert len(client.get("/api/export").json()["entries"]) == total
    assert client.get("/api/meals/" + identifier).json()["revision"] == total + 1


@pytest.mark.parametrize("fault", ["product", "portion", "line", "basis", "relation", "empty_meal", "water", "settings", "schema"])
def test_invalid_nutrition_snapshot_cannot_advance_verification(diary, tmp_path, fault):
    from diary.infrastructure.backup import GROUP, checksum
    from diary.bootstrap import backup_storage
    from diary.infrastructure.database import database_engine
    from diary.tables import meal_line, product, product_portion, water, water_settings
    client, database = diary
    historical = nutrition_history(client)
    env = repository(tmp_path)
    command(database, "backup", env=env)
    command(database, "verify", env=env)
    before = client.get("/api/backup-status").json()
    bundle = tmp_path / "bad-bundle"
    with pytest.MonkeyPatch.context() as patch:
        for key in ["DIARY_RECOVERY_CONFIG", "DIARY_RELEASE"]:
            patch.setenv(key, env[key])
        manifest = backup_storage(database).make_bundle(str(bundle), datetime.now(timezone.utc))
    engine = database_engine(bundle / "diary.sqlite3")
    try:
        with engine.begin() as connection:
            if fault == "product":
                connection.exec_driver_sql("PRAGMA defer_foreign_keys=ON")
                connection.execute(update(product).values(id="invalid-uuid"))
                connection.execute(update(product_portion).values(product_id="invalid-uuid"))
            elif fault == "portion":
                connection.execute(update(product_portion).values(id="invalid-uuid"))
            elif fault == "line":
                connection.execute(update(meal_line).where(meal_line.c.kind == "product").values(product_id="invalid-uuid"))
            elif fault == "basis":
                connection.exec_driver_sql("PRAGMA ignore_check_constraints=ON")
                connection.execute(update(meal_line).values(basis_quantity=0))
            elif fault == "relation":
                connection.exec_driver_sql("PRAGMA defer_foreign_keys=ON")
                connection.execute(update(meal_line).where(meal_line.c.meal_id == historical["id"]).values(meal_id=str(uuid4())))
                connection.exec_driver_sql("PRAGMA defer_foreign_keys=OFF")
            elif fault == "empty_meal":
                connection.execute(delete(meal_line))
            elif fault == "water":
                connection.execute(update(water).where(water.c.deleted_at.is_not(None)).values(id="invalid-uuid"))
            elif fault == "settings":
                connection.execute(update(water_settings).values(volumes_ml="[250,250]"))
            else:
                connection.execute(update(table("alembic_version", column("version_num"))).values(version_num="future-schema"))
    finally:
        engine.dispose()
    manifest.files["diary.sqlite3"] = checksum(bundle / "diary.sqlite3")
    (bundle / "manifest.json").write_text(manifest.model_dump_json(indent=2))
    subprocess.run(["restic", "backup", ".", "--tag", GROUP], cwd=bundle, env=env, check=True, capture_output=True)
    command(database, "verify", env=env, ok=False)
    after = client.get("/api/backup-status").json()
    assert after["last_verification"] == before["last_verification"]
    assert after["verification_snapshot"] == before["verification_snapshot"]
    assert after["verification_error"] is not None
    assert client.get("/api/export").status_code == 200


def test_status_is_private_and_marks_external_copy_overdue(diary):
    client, database = diary
    path = database.with_suffix(".backup-status.json")
    path.write_text(json.dumps({"last_external_success": "2000-01-01T00:00:00Z"}))
    assert client.get("/api/backup-status").json()["overdue"] is True
    path.write_text(json.dumps({"last_external_success": datetime.now(timezone.utc).isoformat()}))
    assert client.get("/api/backup-status").json()["overdue"] is False
    client.cookies.clear()
    assert client.get("/api/backup-status").status_code == 401


def test_parallel_command_cannot_overwrite_status_or_points(diary, tmp_path):
    client, database = diary
    env = repository(tmp_path)
    before = client.get("/api/backup-status").json()
    with database.with_suffix(".backup.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        command(database, "backup", env=env, ok=False)
    assert points(env) == []
    assert client.get("/api/backup-status").json() == before


def test_bad_readback_stays_pending_and_never_counts_as_success(diary, tmp_path):
    client, database = diary
    env = repository(tmp_path)
    command(database, "backup", env=env)
    before = points(env)
    original_status = client.get("/api/backup-status").json()
    bin_path = tmp_path / "bin"
    bin_path.mkdir()
    wrapper = bin_path / "restic"
    real = subprocess.run(["which", "restic"], capture_output=True, text=True, check=True).stdout.strip()
    wrapper.write_text(f'#!/bin/sh\n{real} "$@"\nresult=$?\nif [ "$1" = "restore" ] && [ "$result" = 0 ]; then\n printf corrupt > "$4/diary.sqlite3"\nfi\nexit "$result"\n')
    wrapper.chmod(0o700)
    command(database, "backup", env={**env, "PATH": str(bin_path) + ":" + env["PATH"]}, ok=False)
    after = points(env)
    assert all(any(old["id"] == point["id"] for point in after) for old in before)
    assert len([point for point in after if "pending" in point["tags"]]) == 1
    status = client.get("/api/backup-status").json()
    assert status["last_local_success"] == original_status["last_local_success"]
    assert status["error"] is not None
    command(database, "restore", "--snapshot", "latest", "--target", str(tmp_path / "valid"), env=env)
