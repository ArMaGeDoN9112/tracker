from uuid import uuid4

import pytest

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
    assert client.get("/api/export").json()["habits"] == habits.json()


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
