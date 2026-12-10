from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from fastapi.testclient import TestClient

from diary.app import create_app
from test_access import ORIGIN
from test_entries import diary
from test_routines import URL, create_exercise
from test_update_routine_items import COMPLETIONS, make_routine


def test_rename_only_changes_name_and_revision_with_frozen_history_and_durable_replay(diary):
    client, database = diary
    first = create_exercise(client, "time")["result_id"]
    second = create_exercise(client, "check")["result_id"]
    items = [
        {"exercise_id": first, "planned_count": 40},
        {"exercise_id": second, "planned_count": None},
        {"exercise_id": first, "planned_count": 12},
    ]
    identifier = make_routine(client, items, "Прежняя зарядка")
    other = make_routine(client, items, "Следующая зарядка")
    before = client.get(URL).json()

    def complete(day):
        response = client.post(COMPLETIONS, json={
            "operation_id": str(uuid4()), "routine_id": identifier, "day": day,
        })
        assert response.status_code == 200
        return client.get(f"{URL}/{identifier}/completion", params={"day": day}).json()["completion"]

    old_completion = complete("2025-01-03")
    path = f"{URL}/{identifier}/name"
    payload = {"operation_id": str(uuid4()), "expected_revision": 1, "name": "  Новая зарядка ☀  "}
    result = client.put(path, json=payload)
    assert result.status_code == 200 and result.headers["cache-control"] == "no-store"
    accepted = result.json()
    assert accepted["result_id"] == identifier and accepted["revision"] == 2
    assert accepted["action"] == "rename_routine" and accepted["replayed"] is False
    current = [row | {"name": "Новая зарядка ☀", "revision": 2} if row["id"] == identifier else row for row in before]
    assert client.get(URL).json() == current
    export = client.get("/api/export").json()
    assert export["schema_version"] == 19 and export["routines"] == current
    assert export["routine_completions"][0]["snapshot"] == old_completion["snapshot"]
    new_completion = complete("2025-01-04")
    assert old_completion["snapshot"]["name"] == "Прежняя зарядка"
    assert new_completion["snapshot"] == old_completion["snapshot"] | {"name": "Новая зарядка ☀"}
    assert client.put(path, json=payload | {"operation_id": str(uuid4())}).json()["code"] == "revision_conflict"
    assert client.put(f"{URL}/{other}/name", json=payload).json()["code"] == "operation_conflict"
    assert client.put(path, json=payload | {"name": "Иное имя"}).json()["code"] == "operation_conflict"

    assert client.put(f"{URL}/{identifier}/items", json={
        "operation_id": str(uuid4()), "expected_revision": 2, "items": items[::-1],
    }).json()["revision"] == 3
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as reopened:
        reopened.cookies.update(client.cookies)
        reopened.headers.update(client.headers)
        same = payload | {"name": "Новая зарядка ☀", "operation_id": payload["operation_id"].upper()}
        assert reopened.put(f"{URL}/{identifier.upper()}/name", json=same).json() == accepted | {"replayed": True}
        assert reopened.get(URL).json() == [
            row | {"items": items[::-1], "revision": 3} if row["id"] == identifier else row for row in current
        ]
        assert reopened.get(f"{URL}/{identifier}/completion", params={"day": "2025-01-03"}).json()[
            "completion"
        ] == old_completion


def test_rename_requires_session_origin_csrf_and_name_only(diary):
    client, _ = diary
    exercise = create_exercise(client, "check")["result_id"]
    identifier = make_routine(client, [{"exercise_id": exercise}])
    payload = {"operation_id": str(uuid4()), "expected_revision": 1, "name": "Я" * 120}
    path = f"{URL}/{identifier}/name"
    before = client.get(URL).json()
    for change in ({"items": []}, {"name": " "}, {"name": "Я" * 121}, {"expected_revision": True}):
        assert client.put(path, json=payload | change).status_code == 422
    assert client.put(path, json=payload, headers={"Origin": "https://other.invalid"}).status_code == 403
    assert client.put(path, json=payload, headers={"X-CSRF-Token": "invalid"}).status_code == 403
    assert client.put(f"{URL}/{uuid4()}/name", json=payload).status_code == 404
    assert client.get(URL).json() == before
    assert client.put(path, json=payload).json()["revision"] == 2
    client.cookies.clear()
    response = client.put(path, json=payload)
    assert response.status_code == 401 and response.headers["cache-control"] == "no-store"


def test_rename_and_item_edit_share_revision(diary):
    client, _ = diary
    first = create_exercise(client, "time")["result_id"]
    items = [{"exercise_id": first, "planned_count": 30}]
    identifier = make_routine(client, items)
    before, = client.get(URL).json()
    updated = [{"exercise_id": first, "planned_count": 12}]
    requests = [
        (f"{URL}/{identifier}/name", {"name": "Переименованный комплекс"}),
        (f"{URL}/{identifier}/items", {"items": updated}),
    ]

    def run(request):
        path, change = request
        return client.put(path, json={"operation_id": str(uuid4()), "expected_revision": 1, **change})

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run, requests))
    assert sorted(result.status_code for result in results) == [200, 409]
    winner = next(index for index, result in enumerate(results) if result.status_code == 200)
    assert results[1 - winner].json()["code"] == "revision_conflict"
    assert client.get(URL).json() == [before | requests[winner][1] | {"revision": 2}]
