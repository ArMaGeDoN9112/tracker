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
    assert export["books"] == books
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
