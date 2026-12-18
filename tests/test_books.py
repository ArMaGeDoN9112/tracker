from uuid import uuid4

import pytest

from test_entries import diary


BOOKS = "/api/books"


def book(**changes):
    return {"operation_id": str(uuid4()), "title": "  Остров  ", "author": "  Пример автора  ",
            "status": "reading"} | changes


def test_catalog_normalizes_text_and_retries_without_duplicating(diary):
    client, _ = diary
    assert client.get(BOOKS).json() == []
    ids = set()
    for status in ("want_to_read", "reading", "finished", "paused"):
        payload = book(status=status, total_pages=200) if status == "reading" else book(status=status)
        response = client.post(BOOKS, json=payload)
        assert response.status_code == 200, response.json()
        receipt = response.json()
        ids.add(receipt["result_id"])
        assert receipt["action"] == "create_book"
        assert receipt["revision"] == 1
        assert receipt["replayed"] is False
        replay = client.post(BOOKS, json=payload | {"title": "Остров", "author": "Пример автора"}).json()
        assert replay["replayed"] is True
        assert replay["result_id"] == receipt["result_id"]
        assert client.post(BOOKS, json=payload | {"title": "Другая книга"}).status_code == 409
    result = client.get(BOOKS)
    assert result.status_code == 200
    assert result.headers["cache-control"] == "no-store"
    books = result.json()
    assert len(books) == 4
    assert {item["id"] for item in books} == ids
    assert [(item["created_at"], item["id"]) for item in books] == sorted(
        (item["created_at"], item["id"]) for item in books
    )
    for item in books:
        assert (item["title"], item["author"]) == ("Остров", "Пример автора")
        assert item["total_pages"] == (200 if item["status"] == "reading" else None)
    export = client.get("/api/export").json()
    assert export["books"] == [{k: v for k, v in item.items() if k != "revision"} for item in books]
    assert export["habit_marks"] == export["habit_quantities"] == []


@pytest.mark.parametrize("changes", [
    {"title": "  "}, {"title": "x" * 201}, {"author": ""}, {"status": "unknown"},
    {"total_pages": 0}, {"total_pages": 1.5}, {"total_pages": True}, {"total_pages": "200"},
    {"total_pages": 2147483648}, {"history": []},
])
def test_invalid_book_does_not_create_record(diary, changes):
    client, _ = diary
    assert client.post(BOOKS, json=book(**changes)).status_code == 422
    assert client.get(BOOKS).json() == []


def test_books_require_session_and_mutations_require_csrf(diary):
    client, _ = diary
    del client.headers["X-CSRF-Token"]
    assert client.get(BOOKS).status_code == 200
    assert client.post(BOOKS, json=book()).status_code == 403
    client.cookies.clear()
    assert client.get(BOOKS).status_code == 401
    assert client.post(BOOKS, json=book()).status_code == 401


def test_change_book_status_only_replays_and_protects_newer_versions(diary):
    client, _ = diary
    result = client.post(BOOKS, json=book(total_pages=200)).json()
    book_id = result["result_id"]
    path = f"{BOOKS}/{book_id}/status"
    day = client.get("/api/reading").json()["day"]
    assert client.post("/api/reading", json={
        "operation_id": str(uuid4()), "book_id": book_id, "day": day, "pages": 6,
    }).status_code == 200
    entries = client.get("/api/reading").json()
    original = client.get(BOOKS).json()[0]

    edit = {"operation_id": str(uuid4()), "status": "paused", "expected_revision": 1}
    response = client.put(path, json=edit)
    assert response.status_code == 200, response.json()
    assert response.json()["action"] == "set_book_status"
    assert response.json()["revision"] == 2
    assert client.put(path, json=edit).json()["replayed"] is True
    assert client.put(path, json=edit | {"status": "finished"}).json()["code"] == "operation_conflict"
    assert client.put(path, json=edit | {"operation_id": str(uuid4())}).json()["code"] == "revision_conflict"
    assert client.put(path, json=edit | {"operation_id": str(uuid4()), "title": "Другая книга"}).status_code == 422
    assert client.put(f"{BOOKS}/{uuid4()}/status", json=edit | {"operation_id": str(uuid4())}).status_code == 404
    assert client.get(BOOKS).json() == [original | {"status": "paused", "revision": 2}]
    assert client.get("/api/reading").json() == entries
    export = client.get("/api/export").json()
    assert export["books"][0]["status"] == "paused"
    assert "revision" not in export["books"][0]

    del client.headers["X-CSRF-Token"]
    assert client.put(path, json=edit).status_code == 403
    client.cookies.clear()
    assert client.put(path, json=edit).status_code == 401


def test_existing_book_gets_first_revision_on_schema_upgrade(tmp_path):
    from pathlib import Path

    from alembic import command
    from alembic.config import Config
    from sqlalchemy import insert, select

    from diary.infrastructure.database import database_engine, migrate
    from diary.tables import book as book_table

    database = tmp_path / "existing.sqlite3"
    engine = database_engine(database)
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "migrations"))
    identifier = str(uuid4())
    try:
        with engine.begin() as connection:
            config.attributes["connection"] = connection
            command.upgrade(config, "023_reading_skips")
            connection.execute(insert(book_table).values(
                id=identifier, title="Старая тестовая книга", author="Автор", status="reading",
                total_pages=128, created_at=1792400000000,
            ))
        migrate(database)
        with engine.connect() as connection:
            row = connection.execute(select(book_table)).mappings().one()
            assert (row["id"], row["status"], row["total_pages"], row["revision"]) == (identifier, "reading", 128, 1)
    finally:
        engine.dispose()


def test_edit_book_metadata_replays_without_changing_status_or_reading(diary):
    client, _ = diary
    book_id = client.post(BOOKS, json=book(total_pages=200)).json()["result_id"]
    path = f"{BOOKS}/{book_id}/metadata"
    day = client.get("/api/reading").json()["day"]
    assert client.post("/api/reading", json={
        "operation_id": str(uuid4()), "book_id": book_id, "day": day, "pages": 6,
    }).status_code == 200
    entries = client.get("/api/reading").json()
    original = client.get(BOOKS).json()[0]
    edit = {"operation_id": str(uuid4()), "expected_revision": 1,
            "title": "  Остров исправлен  ", "author": "  Другой автор  ", "total_pages": None}

    saved = client.put(path, json=edit)
    assert saved.status_code == 200, saved.json()
    assert saved.json()["action"] == "edit_book_metadata"
    assert saved.json()["result_id"] == book_id
    assert saved.json()["revision"] == 2
    assert not saved.json()["replayed"]
    normalized = {"title": "Остров исправлен", "author": "Другой автор", "total_pages": None}
    conflict = client.put(f"{BOOKS}/{book_id}/status", json={
        "operation_id": str(uuid4()), "expected_revision": 1, "status": "paused",
    })
    assert conflict.status_code == 409 and conflict.json()["code"] == "revision_conflict"
    assert client.put(f"{BOOKS}/{book_id}/status", json={
        "operation_id": str(uuid4()), "expected_revision": 2, "status": "paused",
    }).status_code == 200
    assert client.put(path, json=edit | normalized).json()["replayed"] is True
    assert client.put(path, json=edit | {"author": "Третий автор"}).json()["code"] == "operation_conflict"
    assert client.put(path, json=edit | {"operation_id": str(uuid4())}).json()["code"] == "revision_conflict"

    assert client.get(BOOKS).json() == [original | normalized | {"status": "paused", "revision": 3}]
    assert client.get("/api/reading").json() == entries
    export = client.get("/api/export").json()
    assert export["books"] == [{k: v for k, v in (original | normalized | {"status": "paused"}).items()
                                if k != "revision"}]


def test_book_metadata_input_rejects_non_metadata_and_requires_auth(diary):
    client, _ = diary
    book_id = client.post(BOOKS, json=book()).json()["result_id"]
    path = f"{BOOKS}/{book_id}/metadata"
    payload = {"operation_id": str(uuid4()), "title": "Новая", "author": "Автор",
               "total_pages": 50, "expected_revision": 1}
    for change in ({"title": " "}, {"author": ""}, {"author": "  "}, {"total_pages": "50"},
                   {"total_pages": 0}, {"status": "paused"}):
        assert client.put(path, json=payload | change).status_code == 422
    assert client.put(path, json={k: v for k, v in payload.items() if k != "total_pages"}).status_code == 422
    assert client.put(f"{BOOKS}/{uuid4()}/metadata", json=payload).status_code == 404
    assert client.get(BOOKS).json()[0]["revision"] == 1
    del client.headers["X-CSRF-Token"]
    assert client.put(path, json=payload).status_code == 403
    client.cookies.clear()
    assert client.put(path, json=payload).status_code == 401
