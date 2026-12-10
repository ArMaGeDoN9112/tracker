from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest

from test_entries import diary
from test_routine_completions import PATH, make_routine, request


def make_habit(client, *, name="Связанная зарядка", kind="check"):
    payload = {"operation_id": str(uuid4()), "name": name, "kind": kind}
    if kind == "quantity":
        payload["unit"] = "повторений"
    result = client.post("/api/habits", json=payload)
    assert result.status_code == 200
    return result.json()["result_id"]


def mark(client, habit_id, day, status, revision=0):
    return client.post(f"/api/habits/{habit_id}/marks", json={
        "operation_id": str(uuid4()), "day": day, "status": status, "expected_revision": revision,
    })


def test_one_linked_fact_appears_in_habit_day_and_summary(diary):
    client, _ = diary
    day = client.get("/api/habits/marks").json()["day"]
    habit = make_habit(client)
    unrelated = make_habit(client)  # Same name as the linked habit is not a link.
    entered = mark(client, unrelated, day, "not_done")
    assert entered.status_code == 200
    before = client.get("/api/export").json()["habit_marks"]
    routine_id, _, _ = make_routine(client)
    payload = request(routine_id, habit_id=habit.upper(), day=day)
    response = client.post(PATH, json=payload)
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    accepted = response.json()
    assert client.post(PATH, json=payload | {"habit_id": habit}).json() == accepted | {"replayed": True}
    assert client.post(PATH, json=payload | {"habit_id": None}).json()["code"] == "operation_conflict"
    marks = client.get("/api/habits/marks", params={"day": day}).json()
    expected = {"id": accepted["result_id"], "habit_id": habit, "day": day, "status": "done",
                "revision": 1, "updated_at": accepted["completed_at"]}
    assert sorted(marks["marks"], key=lambda item: item["habit_id"]) == sorted(
        [before[0] | {"source": "habit", "completion_id": None},
         expected | {"source": "routine_completion", "completion_id": accepted["result_id"]}],
        key=lambda item: item["habit_id"],
    )
    summary = client.get("/api/habits/summary", params={"end": day, "days": 1}).json()
    by_id = {r["habit_id"]: r for r in summary["habits"]}
    assert by_id[habit]["done"] == 1 and by_id[unrelated]["not_done"] == 1
    assert mark(client, habit, day, None, 1).json()["code"] == "mark_linked_to_routine"
    exported = client.get("/api/export").json()
    saved, = exported["routine_completions"]
    assert saved["id"] == expected["id"] and saved["habit_id"] == habit and saved["minutes"] is None
    assert exported["habit_marks"] == before
    cancel = client.post(f"{PATH}/cancel", json={
        "operation_id": str(uuid4()), "completion_id": accepted["result_id"], "expected_revision": 1,
    })
    assert cancel.status_code == 200
    assert client.get("/api/habits/marks", params={"day": day}).json()["marks"] == [
        before[0] | {"source": "habit", "completion_id": None},
    ]
    assert client.get("/api/export").json()["habit_marks"] == before


@pytest.mark.parametrize(("invalid", "status", "code"), [
    ("missing", 404, "not_found"), ("quantity", 422, "validation"), ("before", 422, "validation"),
    ("occupied", 409, "routine_habit_day_occupied"),
])
def test_bad_link_does_not_save_snapshot_or_consume_uuid(diary, invalid, status, code):
    client, _ = diary
    day = client.get("/api/habits/marks").json()["day"]
    routine_id, _, _ = make_routine(client)
    habit = make_habit(client, kind="quantity" if invalid == "quantity" else "check")
    if invalid == "occupied":
        assert mark(client, habit, day, "not_done").status_code == 200
    payload = request(routine_id, day="2000-01-02" if invalid == "before" else day,
                      habit_id=str(uuid4()) if invalid == "missing" else habit)
    denied = client.post(PATH, json=payload)
    assert denied.status_code == status and denied.json()["code"] == code
    assert client.get("/api/export").json()["routine_completions"] == []
    assert client.post(PATH, json=payload | {"habit_id": None}).status_code == 200
    record, = client.get("/api/export").json()["routine_completions"]
    assert record["habit_id"] is None


def test_cleared_manual_mark_is_preserved_and_two_routines_cannot_claim_a_day(diary):
    client, _ = diary
    day = client.get("/api/habits/marks").json()["day"]
    habit = make_habit(client)
    assert mark(client, habit, day, "not_done").status_code == 200
    assert mark(client, habit, day, None, 1).status_code == 200
    assert client.get("/api/habits/marks").json()["cleared_marks"] == [{"habit_id": habit, "revision": 2}]
    one, *_ = make_routine(client)
    two, *_ = make_routine(client)
    with ThreadPoolExecutor(max_workers=2) as workers:
        calls = [request(routine, day=day, habit_id=habit) for routine in (one, two)]
        replies = list(workers.map(lambda payload: client.post(PATH, json=payload), calls))
    assert sorted(reply.status_code for reply in replies) == [200, 409]
    winner = next(i for i, reply in enumerate(replies) if reply.status_code == 200)
    assert replies[1-winner].json()["code"] == "routine_habit_day_occupied"
    assert client.post(PATH, json=calls[winner]).json()["replayed"] is True
    marked = client.get("/api/habits/marks").json()
    assert marked["cleared_marks"] == []
    assert [row["id"] for row in marked["marks"]] == [replies[winner].json()["result_id"]]
    exported = client.get("/api/export").json()
    assert exported["habit_marks"] == []
    assert [row["habit_id"] for row in exported["routine_completions"]] == [habit]


def test_simultaneous_manual_and_linked_write_cannot_both_win(diary):
    client, _ = diary
    day = client.get("/api/habits/marks").json()["day"]
    habit = make_habit(client)
    routine, *_ = make_routine(client)
    with ThreadPoolExecutor(max_workers=2) as workers:
        manual = workers.submit(mark, client, habit, day, "not_done")
        linked = workers.submit(client.post, PATH, json=request(routine, day=day, habit_id=habit))
    m, l = manual.result(), linked.result()
    assert sorted([m.status_code, l.status_code]) == [200, 409]
    row, = client.get("/api/habits/marks").json()["marks"]
    exported = client.get("/api/export").json()
    if m.status_code == 200:
        assert row["status"] == "not_done" and l.json()["code"] == "routine_habit_day_occupied"
        assert len(exported["habit_marks"]) == 1 and exported["routine_completions"] == []
    else:
        assert row["status"] == "done" and m.json()["code"] == "mark_linked_to_routine"
        assert len(exported["routine_completions"]) == 1 and exported["habit_marks"] == []


def test_paused_habit_rejects_link_without_consuming_request(diary):
    from sqlalchemy import insert

    from diary.infrastructure.database import database_engine
    from diary.tables import habit_transition

    client, database = diary
    day = client.get("/api/habits/marks").json()["day"]
    habit = make_habit(client)
    routine, *_ = make_routine(client)
    engine = database_engine(database)
    try:
        # Seed historical state; the public lifecycle API only schedules future dates.
        with engine.begin() as connection:
            connection.execute(insert(habit_transition).values(
                habit_id=habit, effective_day=day, revision=1, status="paused", created_at=1,
            ))
    finally:
        engine.dispose()
    payload = request(routine, day=day, habit_id=habit)
    result = client.post(PATH, json=payload)
    assert result.status_code == 422 and result.json()["field"] == "day"
    assert client.post(PATH, json=payload | {"habit_id": None}).status_code == 200
    assert client.get("/api/habits/marks").json()["marks"] == []


def test_pre_link_migration_leaves_existing_fact_unlinked_and_replayable(tmp_path):
    from pathlib import Path

    from alembic import command
    from alembic.config import Config
    from fastapi.testclient import TestClient
    from sqlalchemy import inspect, insert

    from admin_setup import create_account
    from diary.app import create_app
    from diary.application.operations import OperationAction, save_receipt
    from diary.infrastructure.database import database_engine, migrate
    from diary.infrastructure.routines import SqliteRoutines
    from diary.infrastructure.water import SqliteReceipts
    from diary.tables import routine_completion
    from test_access import ORIGIN, PASSWORD, login

    database = tmp_path / "v18.sqlite3"
    engine = database_engine(database)
    cfg = Config()
    cfg.set_main_option("script_location", str(Path("migrations").resolve()))
    with engine.begin() as connection:
        cfg.attributes["connection"] = connection
        command.upgrade(cfg, "030_routine_completion")
    create_account(database, "owner", PASSWORD)
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        login(client)
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": client.get("/api/auth/csrf").json()["csrf_token"]})
        day = "2001-02-03"
        routine, *_ = make_routine(client)
        payload = request(routine, day=day)
        completion_id = str(uuid4())
        with engine.begin() as connection:
            snapshot = SqliteRoutines(connection).snapshot(routine)
            assert snapshot is not None
            connection.execute(insert(routine_completion).values(
                id=completion_id, routine_id=routine, day=day, minutes=None,
                snapshot=snapshot.model_dump_json(), created_at=1,
            ))
            save_receipt(SqliteReceipts(connection), OperationAction.COMPLETE_ROUTINE, payload["operation_id"],
                         {"routine_id": routine, "day": day, "minutes": None}, completion_id, 1, 1)
        migrate(database)
        migrate(database)
        assert any(fk["referred_table"] == "habit" for fk in inspect(engine).get_foreign_keys("routine_completion"))
        replay = client.post(PATH, json=payload | {"habit_id": None})
        assert replay.status_code == 200 and replay.json()["replayed"] is True
        assert replay.json()["result_id"] == completion_id
        current, = client.get("/api/export").json()["routine_completions"]
        assert current["id"] == completion_id and current["habit_id"] is None
        assert current["snapshot"] == snapshot.model_dump(mode="json")
        assert client.get("/api/habits/marks", params={"day": day}).json()["marks"] == []
    engine.dispose()
