from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from diary.app import create_app
from test_access import ORIGIN, login
from test_backup import command, repository
from test_entries import diary


@pytest.mark.parametrize(
    ("new_title", "new_total_pages"),
    [("Новое название", 120), ("Старое название", None)],
    ids=["rename", "clear-total-pages"],
)
def test_restored_reading_keeps_original_entry_after_book_metadata_edit(
    diary, tmp_path, new_title, new_total_pages
):
    client, database = diary
    day = "2024-02-29"
    book = {
        "operation_id": str(uuid4()),
        "title": "Старое название",
        "author": "Тестовый автор",
        "status": "reading",
        "total_pages": 120,
    }
    created = client.post("/api/books", json=book)
    assert created.status_code == 200
    book_id = created.json()["result_id"]
    entry = {
        "operation_id": str(uuid4()),
        "book_id": book_id,
        "day": day,
        "pages": 17,
    }
    recorded = client.post("/api/reading", json=entry)
    assert recorded.status_code == 200
    entry_id = recorded.json()["result_id"]
    metadata_path = f"/api/books/{book_id}/metadata"
    edited = client.put(metadata_path, json={
        "operation_id": str(uuid4()),
        "expected_revision": 1,
        "title": new_title,
        "author": book["author"],
        "total_pages": new_total_pages,
    })
    assert edited.status_code == 200

    queries = {
        "catalogue": ("/api/books", {}),
        "journal": ("/api/reading", {"day": day}),
        "summary": ("/api/reading/summary", {"end": day, "days": 7}),
        "last_read": ("/api/reading/book-stats", {}),
    }

    def reading_view(active_client):
        view = {}
        for name, (path, params) in queries.items():
            response = active_client.get(path, params=params)
            assert response.status_code == 200
            view[name] = response.json()
        return view

    expected = reading_view(client)
    assert [(b["id"], b["title"], b["total_pages"]) for b in expected["catalogue"]] == [
        (book_id, new_title, new_total_pages),
    ]
    assert [(r["id"], r["book_id"], r["day"], r["pages"])
            for r in expected["journal"]["entries"]] == [(entry_id, book_id, day, 17)]
    assert expected["summary"]["total_pages"] == 17
    assert expected["summary"]["book_totals"] == [{"book_id": book_id, "pages": 17}]
    assert expected["last_read"] == [
        {
            "book_id": book_id, "pages": 17, "last_read_day": day, "first_read_day": day,
            "reading_days": 1, "reading_entries": 1,
        },
    ]

    env = repository(tmp_path)
    command(database, "backup", "--kind", "manual", env=env)
    if new_total_pages is None:
        filled_again = client.put(metadata_path, json={
            "operation_id": str(uuid4()),
            "expected_revision": 2,
            "title": new_title,
            "author": book["author"],
            "total_pages": 210,
        })
        assert filled_again.status_code == 200
    changed = client.post("/api/reading", json=entry | {"operation_id": str(uuid4()), "pages": 5})
    assert changed.status_code == 200
    assert reading_view(client)["last_read"][0]["reading_entries"] == 2
    assert reading_view(client)["summary"]["total_pages"] == 22

    target = tmp_path / "restored-reading"
    command(database, "restore", "--snapshot", "latest", "--target", str(target), env=env)
    with TestClient(create_app(target / "diary.sqlite3", ORIGIN), base_url=ORIGIN) as restored:
        login(restored)
        assert reading_view(restored) == expected
    live = reading_view(client)
    assert live["summary"]["total_pages"] == 22
    if new_total_pages is None:
        assert live["catalogue"][0]["total_pages"] == 210
