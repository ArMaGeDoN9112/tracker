from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from uuid import uuid4

import pytest
from sqlalchemy.exc import OperationalError

from test_entries import diary
from test_linked_routine_habits import make_habit
from test_routine_completions import PATH, make_routine, request
from test_routines import URL


def create_completion(client, routine_id, **kwargs):
    response = client.post(PATH, json=request(routine_id, **kwargs))
    assert response.status_code == 200
    return response.json()["result_id"]


def read_completion(client, routine_id, day):
    response = client.get(f"{URL}/{routine_id}/completion", params={"day": day})
    assert response.status_code == 200
    return response.json()["completion"]


def edit_payload(revision, minutes):
    return {"operation_id": str(uuid4()), "expected_revision": revision, "minutes": minutes}


def test_add_change_clear_minutes_preserves_record_and_habit_projection(diary):
    client, _ = diary
    day = client.get("/api/habits/marks").json()["day"]
    previous = (date.fromisoformat(day) - timedelta(days=1)).isoformat()
    habit = make_habit(client)
    routine, *_ = make_routine(client)
    neighbor = create_completion(client, routine, day=previous, minutes=8)
    completion = create_completion(client, routine, day=day, habit_id=habit)
    path = f"{PATH}/{completion}/minutes"
    before = read_completion(client, routine, day)
    neighbor_before = read_completion(client, routine, previous)
    before_marks = client.get("/api/habits/marks", params={"day": day}).json()
    before_summary = client.get("/api/habits/summary", params={"end": day, "days": 7}).json()
    assert before_marks["marks"][0]["id"] == completion and before["minutes"] is None

    def totals(end, *, days=1):
        response = client.get(f"{PATH}/summary", params={"days": days, "end": end})
        assert response.status_code == 200
        return [response.json()[key] for key in ("completions", "completions_with_minutes", "total_minutes")]

    assert totals(day) == [1, 0, None]
    initial = edit_payload(1, 14)
    first = client.put(path, json=initial)
    assert first.status_code == 200 and first.headers["cache-control"] == "no-store"
    assert first.json()["action"] == "update_routine_completion_minutes"
    assert first.json()["result_id"] == completion and first.json()["revision"] == 2
    assert totals(day, days=2) == [2, 2, 22]
    assert client.put(path, json=edit_payload(1, 20)).json()["code"] == "revision_conflict"
    assert client.put(path, json=initial | {"minutes": 15}).json()["code"] == "operation_conflict"
    assert client.put(f"{PATH}/{neighbor}/minutes", json=initial).json()["code"] == "operation_conflict"
    assert client.put(path, json=edit_payload(2, 32)).json()["revision"] == 3
    assert client.put(f"{PATH}/{completion.upper()}/minutes", json=initial).json() == first.json() | {"replayed": True}
    assert read_completion(client, routine, day) == before | {"minutes": 32, "revision": 3}
    export = client.get("/api/export").json()
    assert export["schema_version"] == 19
    assert len(export["routine_completions"]) == 2
    assert next(row for row in export["routine_completions"] if row["id"] == completion)["minutes"] == 32
    assert client.put(path, json=edit_payload(3, None)).json()["revision"] == 4
    assert read_completion(client, routine, day) == before | {"revision": 4}
    assert read_completion(client, routine, previous) == neighbor_before
    assert totals(day) == [1, 0, None]
    assert totals(day, days=2) == [2, 1, 8]
    assert client.get("/api/habits/marks", params={"day": day}).json() == before_marks
    assert client.get("/api/habits/summary", params={"end": day, "days": 7}).json() == before_summary
    cancel = {"operation_id": str(uuid4()), "completion_id": completion, "expected_revision": 4}
    assert client.post(f"{PATH}/cancel", json=cancel).json()["revision"] == 5
    replacement = create_completion(client, routine, day=day, minutes=5, habit_id=habit)
    assert client.put(path, json=edit_payload(4, 33)).status_code == 404
    assert client.put(path, json=initial).json() == first.json() | {"replayed": True}
    current = read_completion(client, routine, day)
    assert current["id"] == replacement and current["minutes"] == 5 and current["revision"] == 1


@pytest.mark.parametrize("invalid", [{}, {"minutes": 0}, {"minutes": 1441}, {"minutes": "15"},
                                     {"minutes": True}, {"minutes": 1.5}, {"minutes": 12, "habit_id": None}])
def test_minutes_validation_never_consumes_the_operation(diary, invalid):
    client, _ = diary
    routine, *_ = make_routine(client)
    completion = create_completion(client, routine)
    path = f"{PATH}/{completion}/minutes"
    payload = edit_payload(1, 1440)
    invalid_payload = {key: value for key, value in payload.items() if key != "minutes"} | invalid
    assert client.put(path, json=invalid_payload).status_code == 422
    assert read_completion(client, routine, "2026-10-19")["minutes"] is None
    assert client.put(path, json=payload).json()["revision"] == 2


def test_private_write_and_atomic_receipt_failure_with_competing_revisions(diary, monkeypatch):
    client, _ = diary
    routine, *_ = make_routine(client)
    completion = create_completion(client, routine, minutes=7)
    path = f"{PATH}/{completion}/minutes"
    payload = edit_payload(1, 20)
    assert client.put(path, json=payload, headers={"Origin": "https://invalid.test"}).status_code == 403
    assert client.put(path, json=payload, headers={"X-CSRF-Token": "invalid"}).status_code == 403
    assert client.put(f"{PATH}/{uuid4()}/minutes", json=payload).status_code == 404

    def fail(_self, _receipt):
        raise OperationalError("synthetic receipt error", {}, Exception())

    with monkeypatch.context() as patch:
        patch.setattr("diary.infrastructure.routines.SqliteReceipts.add", fail)
        assert client.put(path, json=payload).status_code == 503
    before = read_completion(client, routine, "2026-10-19")
    assert before["minutes"] == 7 and before["revision"] == 1
    candidates = [payload, edit_payload(1, None)]
    with ThreadPoolExecutor(max_workers=2) as workers:
        outcomes = list(workers.map(lambda item: client.put(path, json=item), candidates))
    assert sorted(response.status_code for response in outcomes) == [200, 409]
    winner = next(i for i, response in enumerate(outcomes) if response.status_code == 200)
    assert client.put(path, json=candidates[winner]).json() == outcomes[winner].json() | {"replayed": True}
    assert read_completion(client, routine, "2026-10-19") == before | {"minutes": candidates[winner]["minutes"], "revision": 2}
    client.cookies.clear()
    response = client.put(path, json=payload)
    assert response.status_code == 401 and response.headers["cache-control"] == "no-store"
