from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from diary.app import create_app
from diary.domain.time import milliseconds
from test_access import ORIGIN, login
from test_entries import diary


URL = "/api/reading"


def create_book(client, title="Вымышленная книга"):
    response = client.post("/api/books", json={
        "operation_id": str(uuid4()), "title": title, "author": "Тестовый автор", "status": "reading",
    })
    assert response.status_code == 200
    return response.json()["result_id"]


def reading(book_id, day, pages=12):
    return {"operation_id": str(uuid4()), "book_id": book_id, "day": day, "pages": pages}


def test_reading_totals_reset_at_moscow_midnight_and_export_all_days(diary, monkeypatch):
    _, database = diary
    now = [milliseconds(datetime(2026, 12, 6, 20, 59, 59, tzinfo=UTC))]
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: now[0])
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        login(client)
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": client.get("/api/auth/csrf").json()["csrf_token"]})
        first = create_book(client)
        second = create_book(client, "Другая книга")
        assert client.get(URL).json() == {"day": "2026-12-06", "entries": [], "totals": [], "total_pages": 0}
        payload = reading(first, "2026-12-06")
        first_write = client.post(URL, json=payload)
        assert first_write.status_code == 200, first_write.json()
        assert first_write.json()["action"] == "add_reading_entry"
        assert client.post(URL, json=payload).json()["replayed"] is True
        assert client.post(URL, json=payload | {"pages": 13}).status_code == 409
        assert client.post(URL, json=payload | {"book_id": second}).status_code == 409
        assert client.post(URL, json=reading(first, "2026-12-06", 5)).status_code == 200
        assert client.post(URL, json=reading(second, "2026-12-06", 7)).status_code == 200
        assert client.post(URL, json=reading(first, "2026-12-07")).status_code == 422
        result = client.get(URL)
        assert result.headers["cache-control"] == "no-store"
        items = result.json()
        assert len(items["entries"]) == 3
        assert items["total_pages"] == 24
        assert {item["book_id"]: item["pages"] for item in items["totals"]} == {first: 17, second: 7}

        now[0] += 1000
        assert client.get(URL).json() == {"day": "2026-12-07", "entries": [], "totals": [], "total_pages": 0}
        assert client.post(URL, json=reading(second, "2026-12-07", 3)).status_code == 200
        assert client.get(URL).json()["total_pages"] == 3
        assert client.get(URL, params={"day": "2026-12-06"}).json() == items
        export = client.get("/api/export").json()
        assert export["reading_entries"] == items["entries"] + client.get(URL).json()["entries"]
        assert export["habit_marks"] == export["habit_quantities"] == []


@pytest.mark.parametrize("changes", [
    {"pages": False}, {"pages": 1.5}, {"pages": 0}, {"pages": "12"}, {"pages": 2147483648},
    {"day": "2026-02-29"}, {"day": 1792400000000}, {"book_id": "not-a-uuid"},
])
def test_reading_strict_inputs(diary, changes):
    client, _ = diary
    book_id = create_book(client)
    day = client.get(URL).json()["day"]
    assert client.post(URL, json=reading(book_id, day) | changes).status_code == 422
    assert client.get(URL).json()["entries"] == []


def test_reading_requires_existing_book_and_private_session(diary):
    client, _ = diary
    day = client.get(URL).json()["day"]
    missing = reading(str(uuid4()), day)
    assert client.post(URL, json=missing).status_code == 404
    assert client.get(f"{URL}?day=invalid").status_code == 422
    assert client.get(URL).json()["entries"] == []
    del client.headers["X-CSRF-Token"]
    assert client.post(URL, json=missing).status_code == 403
    client.cookies.clear()
    assert client.get(URL).status_code == 401
    assert client.post(URL, json=missing).status_code == 401
