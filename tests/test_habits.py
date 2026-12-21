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
    assert all(item["revision"] == 1 for item in habits.json())
    assert client.get("/api/export").json()["habits"] == [
        {key: value for key, value in item.items() if key != "revision"} for item in habits.json()
    ]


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
    assert client.get(day).json() == {"day": "2026-10-19", "marks": [], "cleared_marks": []}
    first = {"operation_id": str(uuid4()), "day": "2026-10-19", "status": "not_done", "expected_revision": 0}
    response = client.post(url, json=first)
    assert response.status_code == 200, response.json()
    mark_id = response.json()["result_id"]
    assert client.get(day).json()["marks"][0]["status"] == "not_done"
    clock[0] += 1000
    empty = client.get(day)
    assert empty.headers["cache-control"] == "no-store"
    assert empty.json() == {"day": "2026-10-20", "marks": [], "cleared_marks": []}
    edited = first | {"operation_id": str(uuid4()), "status": "done", "expected_revision": 1}
    update = client.post(url, json=edited).json()
    assert (update["result_id"], update["revision"]) == (mark_id, 2)
    assert client.post(url, json=first).json()["replayed"] is True
    assert client.post(url, json=first | {"day": "2026-10-20"}).status_code == 409
    stale = client.post(url, json=first | {"operation_id": str(uuid4())})
    assert stale.status_code == 409
    assert stale.json()["code"] == "revision_conflict"
    marks = client.get(day, params={"day": first["day"]}).json()["marks"]
    expected = [{
        "id": mark_id, "habit_id": habit_id, "day": first["day"], "status": "done",
        "revision": 2, "updated_at": "2026-10-19T21:00:00.000Z",
    }]
    export = client.get("/api/export").json()
    assert export["schema_version"] == 19
    assert marks == [expected[0] | {"source": "habit", "completion_id": None}]
    assert export["habit_marks"] == expected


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


def test_clear_mark_keeps_revision_and_does_not_export_an_explicit_skip(marked_habit):
    client, habit_id, _ = marked_habit
    path = f"/api/habits/{habit_id}/marks"
    set_mark = {"operation_id": str(uuid4()), "day": "2026-10-19", "status": "not_done", "expected_revision": 0}
    assert client.post(path, json=set_mark | {"status": None}).status_code == 422
    response = client.post(path, json=set_mark)
    assert response.status_code == 200
    mark_id = response.json()["result_id"]
    cleared = set_mark | {"operation_id": str(uuid4()), "status": None, "expected_revision": 1}
    response = client.post(path, json=cleared)
    assert response.status_code == 200, response.json()
    assert response.json()["result_id"] == mark_id
    assert response.json()["revision"] == 2
    assert client.get("/api/habits/marks").json() == {
        "day": "2026-10-19", "marks": [], "cleared_marks": [{"habit_id": habit_id, "revision": 2}],
    }
    assert client.get("/api/export").json()["habit_marks"] == []
    for stale_revision in (0, 1):
        stale = set_mark | {"operation_id": str(uuid4()), "status": "done", "expected_revision": stale_revision}
        assert client.post(path, json=stale).json()["code"] == "revision_conflict"
    assert client.post(path, json=cleared | {"operation_id": str(uuid4()), "expected_revision": 2}).status_code == 422
    new_mark = set_mark | {"operation_id": str(uuid4()), "status": "done", "expected_revision": 2}
    response = client.post(path, json=new_mark)
    assert response.status_code == 200
    assert (response.json()["result_id"], response.json()["revision"]) == (mark_id, 3)
    assert client.post(path, json=cleared).json()["replayed"] is True
    day = client.get("/api/habits/marks").json()
    assert day["marks"][0]["status"] == "done"
    assert day["cleared_marks"] == []


def test_export_keeps_edited_habit_and_only_its_active_daily_marks(marked_habit):
    client, habit_id, clock = marked_habit
    path = f"/api/habits/{habit_id}/marks"
    cleared_day, kept_day = "2026-10-19", "2026-10-20"
    first_mark = {
        "operation_id": str(uuid4()), "day": cleared_day, "status": "done", "expected_revision": 0,
    }
    created = client.post(path, json=first_mark)
    assert created.status_code == 200
    cleared_id = created.json()["result_id"]
    clock[0] += 1000
    kept = client.post(path, json=first_mark | {"operation_id": str(uuid4()), "day": kept_day})
    assert kept.status_code == 200
    kept_id = kept.json()["result_id"]
    assert kept_id != cleared_id

    original = client.get("/api/export")
    assert original.status_code == 200
    before = original.json()
    assert len(before["habits"]) == 1
    habit = before["habits"][0]
    assert (habit["id"], habit["description"]) == (habit_id, "")
    marks = {entry["id"]: entry for entry in before["habit_marks"]}
    assert len(before["habit_marks"]) == 2 and set(marks) == {cleared_id, kept_id}

    description = "Синтетическое описание после правки"
    edited = client.put(f"/api/habits/{habit_id}/metadata", json={
        "operation_id": str(uuid4()), "expected_revision": 1, "name": habit["name"], "description": description,
    })
    assert edited.status_code == 200
    assert (edited.json()["result_id"], edited.json()["revision"]) == (habit_id, 2)
    clear = first_mark | {"operation_id": str(uuid4()), "status": None, "expected_revision": 1}
    removed = client.post(path, json=clear)
    assert removed.status_code == 200
    assert (removed.json()["result_id"], removed.json()["revision"]) == (cleared_id, 2)
    assert client.post(path, json=clear).json() == removed.json() | {"replayed": True}
    assert client.get("/api/habits/marks", params={"day": cleared_day}).json() == {
        "day": cleared_day, "marks": [], "cleared_marks": [{"habit_id": habit_id, "revision": 2}],
    }

    response = client.get("/api/export")
    assert response.status_code == 200
    exported = response.json()
    assert exported["habits"] == [habit | {"description": description}]
    # The tombstone remains in live revision history, but is not a second exported mark.
    assert exported["habit_marks"] == [marks[kept_id]]


def test_migration_preserves_existing_mark(tmp_path):
    from pathlib import Path

    from alembic import command
    from alembic.config import Config
    from sqlalchemy import insert

    from diary.infrastructure.database import database_engine, migrate
    from diary.infrastructure.habits import SqliteHabits
    from diary.tables import habit, habit_mark

    database = tmp_path / "pre-clear.sqlite3"
    engine = database_engine(database)
    config = Config()
    config.set_main_option("script_location", str(Path("migrations").resolve()))
    habit_id, mark_id = str(uuid4()), str(uuid4())
    try:
        with engine.begin() as connection:
            config.attributes["connection"] = connection
            command.upgrade(config, "014_habit_marks")
            connection.execute(insert(habit).values(
                id=habit_id, name="Прогулка", kind="check", description="", created_at=1792400000000,
            ))
            connection.execute(insert(habit_mark).values(
                id=mark_id, habit_id=habit_id, day="2026-10-19", status="done", revision=3, updated_at=1792400000000,
            ))
        migrate(database)
        with engine.connect() as connection:
            marks = SqliteHabits(connection).marks()
            assert [(mark.id, mark.status.value, mark.revision, mark.cleared) for mark in marks] == [
                (mark_id, "done", 3, False),
            ]
    finally:
        engine.dispose()


def test_quantity_habits_sum_decimal_events_per_day_and_replay(marked_habit):
    client, check_id, clock = marked_habit
    created = client.post("/api/habits", json={
        "operation_id": str(uuid4()), "name": "Тренировка", "kind": "quantity", "unit": "ч",
    })
    habit_id = created.json()["result_id"]
    path = f"/api/habits/{habit_id}/quantities"
    payload = {"operation_id": str(uuid4()), "day": "2026-10-19", "amount": "0,1"}
    first = client.post(path, json=payload)
    assert first.status_code == 200, first.json()
    assert first.json()["action"] == "add_habit_quantity"
    second = client.post(path, json=payload | {"operation_id": str(uuid4()), "amount": "0.20"})
    assert second.status_code == 200
    assert client.post(path, json=payload | {"amount": "0.10"}).json()["replayed"] is True
    assert client.post(path, json=payload | {"amount": "0.11"}).status_code == 409
    assert client.post(f"/api/habits/{check_id}/quantities", json=payload | {"operation_id": str(uuid4())}).status_code == 422
    for amount in ("0", "-1", "0.001", "21474836.48", 12, "1e2"):
        assert client.post(path, json=payload | {"operation_id": str(uuid4()), "amount": amount}).status_code == 422
    for other_day in ("2026-10-18", "2026-10-20"):
        assert client.post(path, json=payload | {"operation_id": str(uuid4()), "day": other_day}).status_code == 422
    reading = client.get("/api/habits/quantities")
    assert reading.headers["cache-control"] == "no-store"
    totals = reading.json()
    assert totals["totals"] == [{"habit_id": habit_id, "unit": "ч", "amount": "0.30"}]
    assert sorted(item["amount"] for item in totals["quantities"]) == ["0.10", "0.20"]
    assert client.get("/api/export").json()["habit_quantities"] == [
        {key: value for key, value in item.items() if key != "revision"} | {"deleted_at": None}
        for item in totals["quantities"]
    ]
    clock[0] += 1000
    assert client.get("/api/habits/quantities").json() == {"day": "2026-10-20", "quantities": [], "totals": []}
    assert client.get("/api/habits/quantities?day=2026-10-19").json() == totals
    client.headers.pop("X-CSRF-Token")
    assert client.post(path, json=payload).status_code == 403
    client.cookies.clear()
    assert client.get("/api/habits/quantities").status_code == 401
    assert client.post(path, json=payload).status_code == 401


def test_edit_quantity_checks_revision_and_replays_without_overwriting(marked_habit):
    client, other_id, _ = marked_habit
    created = client.post("/api/habits", json={
        "operation_id": str(uuid4()), "name": "Чтение", "kind": "quantity", "unit": "страниц",
    })
    quantity_habit = created.json()["result_id"]
    prefix = f"/api/habits/{quantity_habit}/quantities"
    saved = client.post(prefix, json={"operation_id": str(uuid4()), "day": "2026-10-19", "amount": "12"})
    assert saved.status_code == 200
    identifier = saved.json()["result_id"]
    url = f"{prefix}/{identifier}"
    edit = {"operation_id": str(uuid4()), "expected_revision": 1, "amount": "14"}
    assert client.put(f"/api/habits/{other_id}/quantities/{identifier}", json=edit).status_code == 404
    assert client.put(url, json=edit | {"amount": 14}).status_code == 422
    assert client.put(url, json=edit | {"day": "2026-10-18"}).status_code == 422
    changed = client.put(url, json=edit)
    assert changed.status_code == 200, changed.json()
    assert (changed.json()["result_id"], changed.json()["revision"]) == (identifier, 2)
    assert client.put(url, json=edit | {"operation_id": str(uuid4())}).json()["code"] == "revision_conflict"
    assert client.put(url, json=edit | {"operation_id": str(uuid4()), "expected_revision": 2, "amount": "9,50"}).status_code == 200
    assert client.put(url, json=edit).json()["replayed"] is True
    reading = client.get("/api/habits/quantities").json()
    assert reading["totals"] == [{"habit_id": quantity_habit, "amount": "9.50", "unit": "страниц"}]
    assert len(reading["quantities"]) == 1
    assert reading["quantities"][0]["revision"] == 3
    assert client.get("/api/export").json()["habit_quantities"][0]["amount"] == "9.50"


def test_delete_quantity_is_revision_checked_and_excluded_from_totals(marked_habit):
    client, other_id, _ = marked_habit
    created = client.post("/api/habits", json={
        "operation_id": str(uuid4()), "name": "Чтение", "kind": "quantity", "unit": "страниц",
    })
    habit_id = created.json()["result_id"]
    prefix = f"/api/habits/{habit_id}/quantities"
    new = {"operation_id": str(uuid4()), "day": "2026-10-19", "amount": "12"}
    saved = client.post(prefix, json=new)
    assert saved.status_code == 200
    identifier = saved.json()["result_id"]
    url = f"{prefix}/{identifier}"
    deletion = {"operation_id": str(uuid4()), "expected_revision": 1}
    assert client.post(f"/api/habits/{other_id}/quantities/{identifier}/delete", json=deletion).status_code == 404
    assert client.put(url, json={"operation_id": str(uuid4()), "expected_revision": 1, "amount": "13"}).status_code == 200
    assert client.post(url + "/delete", json=deletion).json()["code"] == "revision_conflict"
    deletion["expected_revision"] = 2
    deleted = client.post(url + "/delete", json=deletion)
    assert deleted.status_code == 200, deleted.json()
    assert deleted.json()["revision"] == 3
    assert client.post(url + "/delete", json=deletion).json()["replayed"] is True
    assert client.put(url, json={"operation_id": str(uuid4()), "expected_revision": 3, "amount": "14"}).status_code == 404
    assert client.get("/api/habits/quantities").json() == {"day": "2026-10-19", "quantities": [], "totals": []}
    removed = client.get("/api/export").json()["habit_quantities"]
    assert len(removed) == 1
    assert (removed[0]["id"], removed[0]["amount"], removed[0]["deleted_at"]) == (
        identifier, "13.00", "2026-10-19T20:59:59.000Z",
    )


def test_summary_counts_only_eligible_moscow_days_and_distinguishes_missing(marked_habit):
    client, check_id, clock = marked_habit
    mark_path = f"/api/habits/{check_id}/marks"

    def mark(day, status, revision=0):
        response = client.post(mark_path, json={
            "operation_id": str(uuid4()), "day": day, "status": status, "expected_revision": revision,
        })
        assert response.status_code == 200, response.json()

    mark("2026-10-19", "done")
    clock[0] += 1000  # Oct 20 at midnight, Moscow.
    mark("2026-10-20", "not_done")
    habit_response = client.post("/api/habits", json={
        "operation_id": str(uuid4()), "name": "Чтение", "kind": "quantity", "unit": "страниц",
    })
    quantity_id = habit_response.json()["result_id"]
    quantity_path = f"/api/habits/{quantity_id}/quantities"

    def quantity(day, amount):
        response = client.post(quantity_path, json={"operation_id": str(uuid4()), "day": day, "amount": amount})
        assert response.status_code == 200, response.json()
        return response.json()["result_id"]

    quantity("2026-10-20", "5.11")
    quantity("2026-10-20", "10.02")
    clock[0] += 86400000
    mark("2026-10-21", "not_done")
    mark("2026-10-21", None, revision=1)
    removed = quantity("2026-10-21", "11")
    assert client.post(f"{quantity_path}/{removed}/delete", json={
        "operation_id": str(uuid4()), "expected_revision": 1,
    }).status_code == 200

    response = client.get("/api/habits/summary")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    summary = response.json()
    assert (summary["start"], summary["end"]) == ("2026-10-15", "2026-10-21")
    indexed = {habit["habit_id"]: habit for habit in summary["habits"]}
    assert indexed[check_id]["days"] == [
        {"day": "2026-10-19", "status": "done"},
        {"day": "2026-10-20", "status": "not_done"},
        {"day": "2026-10-21", "status": "no_record"},
    ]
    assert [indexed[check_id][key] for key in ("done", "not_done", "no_record")] == [1, 1, 1]
    assert indexed[quantity_id]["days"] == [
        {"day": "2026-10-20", "status": "done"}, {"day": "2026-10-21", "status": "no_record"},
    ]
    assert [indexed[quantity_id][key] for key in ("done", "not_done", "no_record")] == [1, 0, 1]
    assert indexed[check_id]["unit"] is None
    assert indexed[quantity_id]["unit"] == "страниц"
    assert indexed[check_id]["quantity_totals"] == []
    assert indexed[quantity_id]["quantity_totals"] == [{"unit": "страниц", "amount": "15.13"}]
    single = client.get("/api/habits/summary?days=1&end=2026-10-21").json()
    empty_quantity = next(row for row in single["habits"] if row["habit_id"] == quantity_id)
    assert empty_quantity["quantity_totals"] == []
    assert empty_quantity["unit"] == "страниц"
    quantity("2026-10-21", "21474836.47")
    combined = client.get("/api/habits/summary?days=2&end=2026-10-21").json()
    assert next(row for row in combined["habits"] if row["habit_id"] == quantity_id)["quantity_totals"] == [
        {"unit": "страниц", "amount": "21474851.60"},
    ]
    previous = client.get("/api/habits/summary?days=1&end=2026-10-19").json()
    assert [habit["habit_id"] for habit in previous["habits"]] == [check_id]
    assert previous["habits"][0]["done"] == 1
    assert client.get("/api/habits/summary?end=2026-10-18").json()["habits"] == []
    for query in ("end=2026-10-22", "end=2026-02-29", "days=0", "days=32"):
        assert client.get("/api/habits/summary?" + query).status_code == 422
    client.cookies.clear()
    assert client.get("/api/habits/summary").status_code == 401


@pytest.mark.parametrize("kind", ["check", "quantity"])
def test_habit_metadata_edit_preserves_history_and_replays(diary, kind):
    client, _ = diary
    created = client.post("/api/habits", json={
        "operation_id": str(uuid4()), "kind": kind, "name": "Шаги", "description": "Старая подпись",
        "unit": "шаги" if kind == "quantity" else None,
    })
    assert created.status_code == 200, created.text
    identifier = created.json()["result_id"]
    day = client.get("/api/habits/marks").json()["day"]
    values = {"amount": "14.50"} if kind == "quantity" else {"status": "done", "expected_revision": 0}
    history = "/api/habits/quantities" if kind == "quantity" else "/api/habits/marks"
    assert client.post(f"/api/habits/{identifier}/{history.rsplit('/',1)[1]}", json={
        "operation_id": str(uuid4()), "day": day, **values,
    }).status_code == 200
    before = client.get(history).json()
    original = client.get("/api/habits").json()[0]
    endpoint = f"/api/habits/{identifier}/metadata"
    edit = {"operation_id": str(uuid4()), "expected_revision": 1, "name": "  Пешая прогулка  ", "description": "  Новый текст  "}
    for extra in ({"unit": "км"}, {"kind": "check"}, {"name": " "}, {"expected_revision": "1"}):
        assert client.put(endpoint, json=edit | extra).status_code == 422
    assert client.put(f"/api/habits/{uuid4()}/metadata", json=edit).status_code == 404
    first = client.put(endpoint, json=edit)
    assert first.status_code == 200, first.text
    result = first.json()
    assert (result["action"], result["result_id"], result["revision"]) == ("edit_habit_metadata", identifier, 2)
    assert client.get("/api/habits").json() == [
        original | {"name": "Пешая прогулка", "description": "Новый текст", "revision": 2}
    ]
    stale = client.put(endpoint, json=edit | {"operation_id": str(uuid4())})
    assert stale.status_code == 409 and stale.json()["code"] == "revision_conflict"
    assert client.put(endpoint, json=edit | {"description": ""}).json()["code"] == "operation_conflict"
    second = client.put(endpoint, json=edit | {
        "operation_id": str(uuid4()), "expected_revision": 2, "description": "",
    })
    assert second.json()["revision"] == 3
    assert client.put(endpoint, json=edit | {"name": "Пешая прогулка"}).json() == result | {"replayed": True}
    assert client.get(history).json() == before
    assert client.get("/api/habits/summary").json()["habits"][0]["name"] == "Пешая прогулка"
    export = client.get("/api/export").json()
    assert export["habits"] == [
        {key: value for key, value in original.items() if key != "revision"}
        | {"name": "Пешая прогулка", "description": ""}
    ]


def test_renaming_quantity_habit_keeps_summary_and_same_named_habit_separate(marked_habit):
    client, _, clock = marked_habit
    base = "/api/habits"
    original, shared = "Читать утром", "Читать"
    first_day, second_day = "2026-10-19", "2026-10-20"

    def create(name):
        response = client.post(base, json={
            "operation_id": str(uuid4()), "name": name, "kind": "quantity", "unit": "страниц",
        })
        assert response.status_code == 200, response.text
        return response.json()["result_id"]

    def add(habit_id, day, amount):
        response = client.post(f"{base}/{habit_id}/quantities", json={
            "operation_id": str(uuid4()), "day": day, "amount": amount,
        })
        assert response.status_code == 200, response.text

    def summary(days):
        response = client.get(f"{base}/summary", params={"days": days, "end": second_day})
        assert response.status_code == 200, response.text
        result = response.json()
        assert len(result["habits"]) == 3
        return result

    target, other = create(original), create(shared)
    add(target, first_day, "1.10")
    clock[0] += 1000  # Cross midnight in Moscow.
    add(target, second_day, "2.20")
    add(other, second_day, "9")
    days = (first_day, second_day)
    history = [client.get(f"{base}/quantities", params={"day": day}).json() for day in days]
    before = {period: summary(period) for period in (7, 30)}
    for result in before.values():
        rows = {row["habit_id"]: row for row in result["habits"]}
        assert rows[target]["name"] == original
        assert rows[target]["quantity_totals"] == [{"unit": "страниц", "amount": "3.30"}]
        assert rows[other]["name"] == shared
        assert rows[other]["quantity_totals"] == [{"unit": "страниц", "amount": "9.00"}]

    edit = client.put(f"{base}/{target}/metadata", json={
        "operation_id": str(uuid4()), "expected_revision": 1, "name": shared, "description": "",
    })
    assert edit.status_code == 200, edit.text
    assert edit.json()["result_id"] == target
    assert [client.get(f"{base}/quantities", params={"day": day}).json() for day in days] == history
    for period, result in before.items():
        expected = [row | {"name": shared} if row["habit_id"] == target else row for row in result["habits"]]
        actual = summary(period)
        assert {key: value for key, value in actual.items() if key != "habits"} == {
            key: value for key, value in result.items() if key != "habits"
        }
        assert {row["habit_id"]: row for row in actual["habits"]} == {
            row["habit_id"]: row for row in expected
        }


def test_existing_habit_gets_first_revision_on_migration(tmp_path):
    from pathlib import Path

    from alembic import command
    from alembic.config import Config
    from sqlalchemy import insert, select

    from diary.infrastructure.database import database_engine, migrate
    from diary.tables import habit, habit_quantity

    database = tmp_path / "existing-habit.sqlite3"
    engine = database_engine(database)
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "migrations"))
    identifier, entry_id = str(uuid4()), str(uuid4())
    try:
        with engine.begin() as connection:
            config.attributes["connection"] = connection
            command.upgrade(config, "025_habit_lifecycle")
            connection.execute(insert(habit).values(
                id=identifier, name="Старая привычка", kind="quantity", unit="мин",
                description="Описание", created_at=1792400000000,
            ))
            connection.execute(insert(habit_quantity).values(
                id=entry_id, habit_id=identifier, day="2026-10-19", amount=1700,
                unit="мин", created_at=1792400000000, revision=2,
            ))
        migrate(database)
        migrate(database)
        with engine.connect() as connection:
            row = connection.execute(select(habit)).mappings().one()
            entry = connection.execute(select(habit_quantity)).mappings().one()
            assert (row["id"], row["unit"], row["description"], row["revision"]) == (identifier, "мин", "Описание", 1)
            assert (entry["id"], entry["habit_id"], entry["amount"], entry["revision"]) == (entry_id, identifier, 1700, 2)
    finally:
        engine.dispose()
