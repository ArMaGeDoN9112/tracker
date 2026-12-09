from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest

from test_entries import diary
from test_routines import URL, create_exercise

COMPLETIONS = "/api/activity/routine-completions"


def make_routine(client, items, name="Тестовый комплекс"):
    response = client.post(URL, json={"operation_id": str(uuid4()), "name": name, "items": items})
    assert response.status_code == 200
    return response.json()["result_id"]


def test_replace_preserves_history_and_other_routines(diary):
    client, _ = diary
    a = create_exercise(client, "time")["result_id"]
    b = create_exercise(client, "check")["result_id"]
    old = [{"exercise_id": a, "planned_count": 35}, {"exercise_id": b, "planned_count": None}]
    routine_id = make_routine(client, old)
    other = make_routine(client, old, "Другой комплекс")
    before = {r["id"]: r for r in client.get(URL).json()}
    assert client.post(COMPLETIONS, json={
        "operation_id": str(uuid4()), "routine_id": routine_id, "day": "2025-01-03", "minutes": 12,
    }).status_code == 200
    history = client.get("/api/export").json()["routine_completions"]
    new = [old[1], old[0] | {"planned_count": 45}, old[0] | {"planned_count": 15}]
    path = f"{URL}/{routine_id}/items"
    payload = {"operation_id": str(uuid4()), "expected_revision": 1, "items": new}
    response = client.put(path, json=payload)
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    receipt = response.json()
    assert receipt["result_id"] == routine_id and receipt["revision"] == 2
    assert receipt["action"] == "update_routine_items" and receipt["replayed"] is False
    current = {r["id"]: r for r in client.get(URL).json()}
    assert current == {routine_id: before[routine_id] | {"items": new, "revision": 2}, other: before[other]}
    export = client.get("/api/export").json()
    assert export["schema_version"] == 19
    assert {r["id"]: r for r in export["routines"]} == current
    assert export["routine_completions"] == history
    assert client.post(COMPLETIONS, json={
        "operation_id": str(uuid4()), "routine_id": routine_id, "day": "2025-01-04",
    }).status_code == 200
    later = client.get("/api/export").json()["routine_completions"]
    assert later[0] == history[0]
    assert [(i["exercise_id"], i["planned_count"]) for i in later[1]["snapshot"]["items"]] == [
        (i["exercise_id"], i["planned_count"]) for i in new
    ]
    assert client.put(path, json=payload | {"operation_id": str(uuid4()), "items": old}).json()["code"] == (
        "revision_conflict"
    )
    assert client.put(path, json=payload | {
        "operation_id": str(uuid4()), "expected_revision": 2, "items": old,
    }).json()["revision"] == 3
    equivalent = payload | {"items": [{"exercise_id": b.upper()}, *new[1:]]}
    assert client.put(f"{URL}/{routine_id.upper()}/items", json=equivalent).json() == receipt | {"replayed": True}
    assert client.put(path, json=payload | {"items": new[::-1]}).json()["code"] == "operation_conflict"
    assert client.put(f"{URL}/{other}/items", json=payload).json()["code"] == "operation_conflict"
    assert next(r for r in client.get(URL).json() if r["id"] == routine_id)["items"] == old


@pytest.mark.parametrize("invalid", ["check_plan", "missing_exercise", "empty", "overflow", "extra", "float"])
def test_invalid_replacement_does_not_change_revision_or_consume_uuid(diary, invalid):
    client, _ = diary
    exercise_id = create_exercise(client, "check")["result_id"]
    initial = {"exercise_id": exercise_id}
    routine_id = make_routine(client, [initial])
    path = f"{URL}/{routine_id}/items"
    payload = {"operation_id": str(uuid4()), "expected_revision": 1, "items": {
        "check_plan": [initial | {"planned_count": 1}],
        "missing_exercise": [initial, {"exercise_id": str(uuid4())}],
        "empty": [], "overflow": [initial] * 101,
        "extra": [initial | {"unit": "seconds"}],
        "float": [initial | {"planned_count": 2.5}],
    }[invalid]}
    before = client.get(URL).json()
    assert client.put(path, json=payload).status_code == (404 if invalid == "missing_exercise" else 422)
    assert client.get(URL).json() == before
    assert client.put(path, json=payload | {"items": [initial, initial]}).json()["revision"] == 2


def test_only_one_concurrent_replacement_wins_and_route_is_private(diary):
    client, _ = diary
    exercise_id = create_exercise(client, "time")["result_id"]
    initial = {"exercise_id": exercise_id}
    routine_id = make_routine(client, [initial])
    path = f"{URL}/{routine_id}/items"
    requests = [
        {"operation_id": str(uuid4()), "expected_revision": 1,
         "items": [initial | {"planned_count": count}]} for count in (12, 31)
    ]
    assert client.put(path, json=requests[0], headers={"Origin": "https://other.invalid"}).status_code == 403
    assert client.put(path, json=requests[0], headers={"X-CSRF-Token": "invalid"}).status_code == 403
    assert client.put(f"{URL}/{uuid4()}/items", json=requests[0]).status_code == 404
    with ThreadPoolExecutor(max_workers=2) as workers:
        results = list(workers.map(lambda request: client.put(path, json=request), requests))
    assert sorted(result.status_code for result in results) == [200, 409]
    winner = next(request for request, result in zip(requests, results) if result.status_code == 200)
    record = client.get(URL).json()[0]
    assert record["items"] == winner["items"] and record["revision"] == 2
    client.cookies.clear()
    response = client.put(path, json=requests[0])
    assert response.status_code == 401 and response.headers["cache-control"] == "no-store"


def test_receipt_failure_rolls_back_items_and_revision(diary, monkeypatch):
    from sqlalchemy.exc import OperationalError

    from diary.infrastructure.water import SqliteReceipts

    client, _ = diary
    exercise_id = create_exercise(client, "time")["result_id"]
    initial = {"exercise_id": exercise_id, "planned_count": 30}
    routine_id = make_routine(client, [initial])
    path = f"{URL}/{routine_id}/items"
    payload = {"operation_id": str(uuid4()), "expected_revision": 1,
               "items": [initial | {"planned_count": 15}, initial]}
    before = client.get(URL).json()

    def fail_receipt(*args):
        raise OperationalError("receipt", {}, RuntimeError("synthetic outage"))

    with monkeypatch.context() as patch:
        patch.setattr(SqliteReceipts, "add", fail_receipt)
        assert client.put(path, json=payload).status_code == 503
    assert client.get(URL).json() == before
    retried = client.put(path, json=payload)
    assert retried.status_code == 200 and retried.json()["revision"] == 2
    assert retried.json()["replayed"] is False
