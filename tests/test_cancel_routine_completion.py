from datetime import date, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.exc import OperationalError

from diary.app import create_app
from diary.infrastructure.database import database_engine
from diary.infrastructure.water import SqliteReceipts
from diary.tables import routine_completion
from test_access import ORIGIN
from test_entries import diary
from test_linked_routine_habits import make_habit, mark
from test_routine_completions import PATH, make_routine, request

CANCEL = f"{PATH}/cancel"


def test_cancel_removes_both_views_without_touching_other_day_or_manual_mark(diary):
    client, database = diary
    day = client.get("/api/habits/marks").json()["day"]
    previous = (date.fromisoformat(day) - timedelta(days=1)).isoformat()
    habit = make_habit(client)
    manual = make_habit(client, name="Утро")
    assert mark(client, manual, day, "not_done").status_code == 200
    assert mark(client, habit, day, "not_done").status_code == 200
    assert mark(client, habit, day, None, 1).status_code == 200
    routine, *_ = make_routine(client)
    neighbor = client.post(PATH, json=request(routine, day=previous))
    assert neighbor.status_code == 200
    payload = request(routine, day=day, habit_id=habit, minutes=11)
    first = client.post(PATH, json=payload)
    assert first.status_code == 200
    completion = first.json()["result_id"]
    cancel = {"operation_id": str(uuid4()), "completion_id": completion, "expected_revision": 1}

    def linked_done():
        summary = client.get("/api/habits/summary", params={"end": day, "days": 7}).json()
        return next(row for row in summary["habits"] if row["habit_id"] == habit)["done"]

    assert linked_done() == 1
    conflict = client.post(CANCEL, json=cancel | {"expected_revision": 2})
    assert conflict.status_code == 409 and conflict.json()["code"] == "revision_conflict"
    accepted = client.post(CANCEL, json=cancel)
    assert accepted.status_code == 200 and accepted.headers["cache-control"] == "no-store"
    assert accepted.json()["result_id"] == completion and accepted.json()["revision"] == 2
    assert linked_done() == 0
    day_view = client.get("/api/habits/marks", params={"day": day}).json()
    assert [(row["habit_id"], row["status"]) for row in day_view["marks"]] == [(manual, "not_done")]
    assert day_view["cleared_marks"] == [{"habit_id": habit, "revision": 2}]
    assert [row["id"] for row in client.get("/api/export").json()["routine_completions"]] == [
        neighbor.json()["result_id"],
    ]
    engine = database_engine(database)
    try:
        with engine.connect() as connection:
            saved = connection.execute(select(routine_completion).where(routine_completion.c.id == completion)).one()
            assert saved.cancelled_at is not None and saved.minutes == 11 and saved.habit_id == habit
    finally:
        engine.dispose()

    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as restarted:
        restarted.cookies.update(client.cookies)
        restarted.headers.update(client.headers)
        assert restarted.post(PATH, json=payload).json() == first.json() | {"replayed": True}
        assert restarted.post(CANCEL, json=cancel | {"completion_id": completion.upper()}).json() == (
            accepted.json() | {"replayed": True}
        )
        assert linked_done() == 0
        new = restarted.post(PATH, json=payload | {"operation_id": str(uuid4())})
        assert new.status_code == 200 and new.json()["result_id"] != completion
        assert restarted.post(CANCEL, json=cancel | {"operation_id": str(uuid4())}).status_code == 404
        assert restarted.post(CANCEL, json=cancel | {"completion_id": new.json()["result_id"]}).json()["code"] == (
            "operation_conflict"
        )
        assert linked_done() == 1


def test_cancel_and_receipt_roll_back_together_on_private_write_failure(diary, monkeypatch):
    client, database = diary
    routine, *_ = make_routine(client)
    first = client.post(PATH, json=request(routine))
    assert first.status_code == 200
    cancel = {"operation_id": str(uuid4()), "completion_id": first.json()["result_id"], "expected_revision": 1}
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as signed_out:
        assert signed_out.post(CANCEL, json=cancel).status_code == 401
    assert client.post(CANCEL, json=cancel, headers={"Origin": "https://invalid.test"}).status_code == 403
    assert client.post(CANCEL, json=cancel, headers={"X-CSRF-Token": "invalid"}).status_code == 403

    def fail_receipt(*args):
        raise OperationalError("insert receipt", {}, RuntimeError("synthetic receipt error"))

    with monkeypatch.context() as patch:
        patch.setattr(SqliteReceipts, "add", fail_receipt)
        assert client.post(CANCEL, json=cancel).status_code == 503
    assert client.get("/api/export").json()["routine_completions"][0]["id"] == cancel["completion_id"]
    final = client.post(CANCEL, json=cancel)
    assert final.status_code == 200 and final.json()["replayed"] is False
    assert client.get("/api/export").json()["routine_completions"] == []
