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
        assert client.get(URL).json() == {"day": "2026-12-06", "entries": [], "totals": [], "total_pages": 0, "status": "no_record", "skip_revision": 0}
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
        assert client.get(URL).json() == {"day": "2026-12-07", "entries": [], "totals": [], "total_pages": 0, "status": "no_record", "skip_revision": 0}
        assert client.post(URL, json=reading(second, "2026-12-07", 3)).status_code == 200
        assert client.get(URL).json()["total_pages"] == 3
        assert client.get(URL, params={"day": "2026-12-06"}).json() == items
        export = client.get("/api/export").json()
        assert export["reading_entries"] == [
            {key: value for key, value in item.items() if key != "revision"} | {"deleted_at": None}
            for item in items["entries"] + client.get(URL).json()["entries"]
        ]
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


def test_correct_pages_only_recalculates_totals_and_rejects_stale_writes(diary):
    client, _ = diary
    day = client.get(URL).json()["day"]
    book_id = create_book(client)
    original = client.post(URL, json=reading(book_id, day, 9)).json()
    path = f"{URL}/{original['result_id']}"
    old_entry = client.get(URL).json()["entries"][0]
    edit = {"operation_id": str(uuid4()), "expected_revision": 1, "pages": 16}
    response = client.put(path, json=edit)
    assert response.status_code == 200, response.json()
    assert response.json()["revision"] == 2
    assert client.put(path, json=edit).json()["replayed"] is True
    assert client.put(path, json=edit | {"pages": 17}).json()["code"] == "operation_conflict"
    assert client.put(path, json=edit | {"operation_id": str(uuid4())}).json()["code"] == "revision_conflict"
    assert client.put(path, json=edit | {"operation_id": str(uuid4()), "pages": 0}).status_code == 422
    assert client.put(path, json=edit | {"operation_id": str(uuid4()), "day": day}).status_code == 422
    assert client.put(f"{URL}/{uuid4()}", json=edit | {"operation_id": str(uuid4())}).status_code == 404
    corrected = client.get(URL).json()
    assert corrected["entries"] == [old_entry | {"pages": 16, "revision": 2}]
    assert corrected["total_pages"] == 16
    assert corrected["totals"] == [{"book_id": book_id, "pages": 16}]
    del client.headers["X-CSRF-Token"]
    assert client.put(path, json=edit).status_code == 403
    client.cookies.clear()
    assert client.put(path, json=edit).status_code == 401


def test_delete_removes_pages_from_day_but_preserves_history_and_receipt(diary):
    client, _ = diary
    day = client.get(URL).json()["day"]
    book_id = create_book(client)
    original = client.post(URL, json=reading(book_id, day, 9)).json()
    path = f"{URL}/{original['result_id']}"
    delete_path = f"{path}/delete"
    edit = {"operation_id": str(uuid4()), "expected_revision": 1, "pages": 16}
    assert client.put(path, json=edit).status_code == 200
    stale = {"operation_id": str(uuid4()), "expected_revision": 1}
    assert client.post(delete_path, json=stale).json()["code"] == "revision_conflict"
    assert client.get(URL).json()["total_pages"] == 16

    payload = stale | {"expected_revision": 2}
    response = client.post(delete_path, json=payload)
    assert response.status_code == 200, response.json()
    assert response.json()["revision"] == 3
    assert client.post(delete_path, json=payload).json()["replayed"] is True
    assert client.post(delete_path, json=stale).json()["code"] == "operation_conflict"
    assert client.put(path, json=edit | {"operation_id": str(uuid4()), "expected_revision": 3}).status_code == 404
    assert client.get(URL).json() == {"day": day, "entries": [], "totals": [], "total_pages": 0, "status": "no_record", "skip_revision": 0}
    history = client.get("/api/export").json()["reading_entries"]
    assert len(history) == 1
    assert history[0]["id"] == original["result_id"]
    assert history[0]["pages"] == 16
    assert history[0]["deleted_at"] == response.json()["completed_at"]
    del client.headers["X-CSRF-Token"]
    assert client.post(delete_path, json=payload).status_code == 403
    client.cookies.clear()
    assert client.post(delete_path, json=payload).status_code == 401


def test_explicit_skip_is_cleared_by_reading_and_does_not_return_after_deletion(diary):
    client, _ = diary
    day = client.get(URL).json()["day"]
    skip = {"operation_id": str(uuid4()), "day": day, "skipped": True, "expected_revision": 0}
    path = f"{URL}/skip"
    assert client.post(path, json=skip | {"skipped": "true"}).status_code == 422
    assert client.post(path, json=skip | {"day": "9999-12-31"}).status_code == 422
    saved = client.post(path, json=skip)
    assert saved.status_code == 200, saved.json()
    assert client.get(URL).json()["status"] == "not_done"
    assert client.get(URL).json()["skip_revision"] == 1
    assert client.post(path, json=skip).json()["replayed"] is True
    assert client.post(path, json=skip | {"skipped": False}).json()["code"] == "operation_conflict"
    assert client.get("/api/export").json()["reading_skips"] == [
        {"id": saved.json()["result_id"], "day": day, "updated_at": saved.json()["completed_at"]},
    ]

    book_id = create_book(client)
    added = client.post(URL, json=reading(book_id, day, 9)).json()
    assert client.get(URL).json()["status"] == "done"
    assert client.get(URL).json()["skip_revision"] == 2
    assert client.get("/api/export").json()["reading_skips"] == []
    new_operation = skip | {"operation_id": str(uuid4())}
    assert client.post(path, json=new_operation | {"expected_revision": 1}).json()["code"] == "revision_conflict"
    assert client.post(path, json=new_operation | {"expected_revision": 2}).status_code == 422
    assert client.post(f"{URL}/{added['result_id']}/delete", json={
        "operation_id": str(uuid4()), "expected_revision": 1,
    }).status_code == 200
    assert client.get(URL).json()["status"] == "no_record"
    assert client.post(path, json=skip).json()["replayed"] is True
    assert client.get(URL).json()["status"] == "no_record"

    assert client.post(path, json=new_operation | {"expected_revision": 2}).status_code == 200
    cleared = client.post(path, json=skip | {
        "operation_id": str(uuid4()), "expected_revision": 3, "skipped": False,
    })
    assert cleared.status_code == 200, cleared.json()
    assert client.get(URL).json()["status"] == "no_record"
    assert client.get(URL).json()["skip_revision"] == 4
    assert client.get("/api/export").json()["reading_skips"] == []
    del client.headers["X-CSRF-Token"]
    assert client.post(path, json=skip).status_code == 403
    client.cookies.clear()
    assert client.post(path, json=skip).status_code == 401


def test_reading_summary_counts_pages_active_skips_and_unlogged_days(diary, monkeypatch):
    _, database = diary
    now = [milliseconds(datetime(2026, 12, 6, 20, 59, 59, tzinfo=UTC))]
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: now[0])
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        login(client)
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": client.get("/api/auth/csrf").json()["csrf_token"]})
        first = create_book(client)
        second = create_book(client, "Вторая тестовая книга")
        assert client.post(URL, json=reading(first, "2026-12-02", 90)).status_code == 200
        for day in ("2026-12-04", "2026-12-05"):
            assert client.post(f"{URL}/skip", json={
                "operation_id": str(uuid4()), "day": day, "skipped": True, "expected_revision": 0,
            }).status_code == 200

        removed = client.post(URL, json=reading(first, "2026-12-05", 23)).json()
        assert client.post(f"{URL}/{removed['result_id']}/delete", json={
            "operation_id": str(uuid4()), "expected_revision": removed["revision"],
        }).status_code == 200
        adjusted = client.post(URL, json=reading(first, "2026-12-06", 11)).json()
        assert client.put(f"{URL}/{adjusted['result_id']}", json={
            "operation_id": str(uuid4()), "expected_revision": adjusted["revision"], "pages": 12,
        }).status_code == 200
        assert client.post(URL, json=reading(second, "2026-12-06", 7)).status_code == 200

        path = f"{URL}/summary"
        result = client.get(path, params={"days": 4})
        assert result.status_code == 200, result.json()
        assert result.headers["cache-control"] == "no-store"
        assert result.json() == {
            "start": "2026-12-03", "end": "2026-12-06", "total_pages": 19,
            "done": 1, "not_done": 1, "no_record": 2,
            "book_totals": [{"book_id": book_id, "pages": pages} for book_id, pages in sorted(((first, 12), (second, 7)))],
            "days": [
                {"day": "2026-12-03", "pages": 0, "status": "no_record"},
                {"day": "2026-12-04", "pages": 0, "status": "not_done"},
                {"day": "2026-12-05", "pages": 0, "status": "no_record"},
                {"day": "2026-12-06", "pages": 19, "status": "done"},
            ],
        }
        assert client.get(path, params={"end": "2026-12-07"}).status_code == 422
        now[0] += 1000
        assert client.get(path).json()["end"] == "2026-12-07"
        assert client.get(path).json()["start"] == "2026-12-01"
        assert client.get(path, params={"days": 4, "end": "2026-12-06"}).json() == result.json()


def test_reading_summary_validates_range_and_requires_session(diary):
    client, _ = diary
    path = f"{URL}/summary"
    for params in ({"days": 0}, {"days": 32}, {"end": "2026-02-29"}):
        assert client.get(path, params=params).status_code == 422
    early = client.get(path, params={"days": 31, "end": "0001-01-02"})
    assert early.status_code == 200, early.json()
    assert early.json()["start"] == "0001-01-01"
    assert early.json()["no_record"] == 2
    assert early.json()["book_totals"] == []
    assert len(early.json()["days"]) == 2
    client.cookies.clear()
    assert client.get(path).status_code == 401


def test_reading_summary_book_totals_match_day_bounds_and_ignore_deletions(diary):
    client, _ = diary
    first = create_book(client)
    second = create_book(client, "Другая книга сводки")
    create_book(client, "Без записей")
    for book_id, day, pages in (
        (first, "2024-01-01", 100), (first, "2024-01-02", 13),
        (second, "2024-01-24", 17), (first, "2024-01-25", 19),
        (first, "2024-01-31", 23), (second, "2024-01-31", 29),
        (first, "2024-02-01", 200),
    ):
        assert client.post(URL, json=reading(book_id, day, pages)).status_code == 200
    removed = client.post(URL, json=reading(second, "2024-01-31", 31))
    assert removed.status_code == 200
    entry_id = removed.json()["result_id"]
    assert client.post(f"{URL}/{entry_id}/delete", json={
        "operation_id": str(uuid4()), "expected_revision": removed.json()["revision"],
    }).status_code == 200

    for days, start, totals in ((7, "2024-01-25", {first: 42, second: 29}), (30, "2024-01-02", {first: 55, second: 46})):
        response = client.get(f"{URL}/summary", params={"days": days, "end": "2024-01-31"})
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        summary = response.json()
        assert summary["start"] == start and summary["end"] == "2024-01-31"
        assert summary["book_totals"] == [{"book_id": book_id, "pages": totals[book_id]} for book_id in sorted(totals)]
        assert summary["total_pages"] == sum(totals.values()) == sum(day["pages"] for day in summary["days"])


def test_reading_summary_thirty_days_crosses_moscow_new_year(diary, monkeypatch):
    _, database = diary
    midnight = milliseconds(datetime(2025, 12, 31, 21, 0, tzinfo=UTC))
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: midnight)
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        login(client)
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": client.get("/api/auth/csrf").json()["csrf_token"]})
        first = create_book(client)
        second = create_book(client, "Другая книга на Новый год")
        for book, day, pages in (
            (first, "2025-12-01", 101),
            (first, "2025-12-02", 13),
            (first, "2025-12-03", 17),
            (second, "2025-12-31", 23),
            (second, "2026-01-01", 29),
        ):
            assert client.post(URL, json=reading(book, day, pages)).status_code == 200

        path = f"{URL}/summary"
        cases = (
            ({"days": 30, "end": "2025-12-31"}, "2025-12-02", "2025-12-31",
             {"2025-12-02": 13, "2025-12-03": 17, "2025-12-31": 23}, {first: 30, second: 23}),
            ({"days": 30}, "2025-12-03", "2026-01-01",
             {"2025-12-03": 17, "2025-12-31": 23, "2026-01-01": 29}, {first: 17, second: 52}),
        )
        for params, start, end, expected_days, expected_books in cases:
            result = client.get(path, params=params)
            assert result.status_code == 200, result.json()
            summary = result.json()
            assert (summary["start"], summary["end"]) == (start, end)
            assert len(summary["days"]) == 30
            assert summary["days"][0]["day"] == start and summary["days"][-1]["day"] == end
            assert {row["day"]: row["pages"] for row in summary["days"] if row["status"] == "done"} == expected_days
            assert summary["done"] == 3 and summary["no_record"] == 27 and summary["not_done"] == 0
            assert summary["book_totals"] == [
                {"book_id": book, "pages": pages} for book, pages in sorted(expected_books.items())
            ]
            assert summary["total_pages"] == sum(expected_days.values())


def test_book_reading_stats_sum_active_entries_and_use_latest_moscow_day(diary):
    client, _ = diary
    path = f"{URL}/book-stats"
    saved = client.post("/api/books", json={
        "operation_id": str(uuid4()), "title": "Синтетическое издание",
        "author": "Тестовый автор", "status": "reading", "total_pages": 10,
    })
    assert saved.status_code == 200
    first = saved.json()["result_id"]
    second = create_book(client, "Другая книга")
    create_book(client, "Нет записей")
    old, latest = "2021-01-03", "2021-01-08"
    assert client.get(path).json() == []
    newest = client.post(URL, json=reading(first, latest, 8))
    assert newest.status_code == 200
    earlier = reading(first, old, 9)
    assert client.post(URL, json=earlier).status_code == 200
    assert client.post(URL, json=earlier).json()["replayed"] is True
    same_day = client.post(URL, json=reading(first, old, 5))
    assert same_day.status_code == 200
    second_entry = client.post(URL, json=reading(second, old, 4))
    assert second_entry.status_code == 200
    assert client.post(f"{URL}/skip", json={
        "operation_id": str(uuid4()), "day": "2021-01-09", "skipped": True, "expected_revision": 0,
    }).status_code == 200

    def stats():
        response = client.get(path)
        assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
        return {
            r["book_id"]: (r["pages"], r["last_read_day"], r["first_read_day"], r["reading_days"], r["reading_entries"])
            for r in response.json()
        }

    assert stats() == {first: (22, latest, old, 2, 3), second: (4, old, old, 1, 1)}
    earliest = "2021-01-02"
    backdated = client.post(URL, json=reading(first, earliest, 2))
    assert backdated.status_code == 200
    assert stats() == {first: (24, latest, earliest, 3, 4), second: (4, old, old, 1, 1)}
    assert client.post(f"{URL}/{backdated.json()['result_id']}/delete", json={
        "operation_id": str(uuid4()), "expected_revision": 1,
    }).status_code == 200
    assert stats() == {first: (22, latest, old, 2, 3), second: (4, old, old, 1, 1)}
    newest_path = f"{URL}/{newest.json()['result_id']}"
    assert client.put(newest_path, json={"operation_id": str(uuid4()), "pages": 7, "expected_revision": 1}).status_code == 200
    assert stats() == {first: (21, latest, old, 2, 3), second: (4, old, old, 1, 1)}
    assert client.post(f"{URL}/{same_day.json()['result_id']}/delete", json={
        "operation_id": str(uuid4()), "expected_revision": 1,
    }).status_code == 200
    assert stats() == {first: (16, latest, old, 2, 2), second: (4, old, old, 1, 1)}
    assert client.post(f"{newest_path}/delete", json={
        "operation_id": str(uuid4()), "expected_revision": 2,
    }).status_code == 200
    assert stats() == {first: (9, old, old, 1, 1), second: (4, old, old, 1, 1)}
    assert client.post(f"{URL}/{second_entry.json()['result_id']}/delete", json={
        "operation_id": str(uuid4()), "expected_revision": 1,
    }).status_code == 200
    assert stats() == {first: (9, old, old, 1, 1)}
    client.cookies.clear()
    assert client.get(path).status_code == 401


def test_recent_book_entries_are_bounded_by_book_and_moscow_day(diary, monkeypatch):
    _, database = diary
    now = [milliseconds(datetime(2026, 12, 6, 20, 59, 59, tzinfo=UTC))]
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: now[0])
    # The registered use cases capture the clock at application construction.
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as recent_client:
        login(recent_client)
        recent_client.headers.update({
            "Origin": ORIGIN, "X-CSRF-Token": recent_client.get("/api/auth/csrf").json()["csrf_token"],
        })
        book = create_book(recent_client)
        same_title = create_book(recent_client)
        path = f"{URL}/books/{book}/recent"
        assert recent_client.get(path).json() == {"entries": [], "has_more": False}
        assert recent_client.get(f"{URL}/books/{uuid4()}/recent").status_code == 404

        def log(book_id, day, pages):
            response = recent_client.post(URL, json=reading(book_id, day, pages))
            assert response.status_code == 200
            return response.json()["result_id"]

        first = log(book, "2026-12-06", 11)
        second = log(book, "2026-12-06", 12)
        removed = log(book, "2026-12-06", 99)
        other = log(same_title, "2026-12-06", 9)
        now[0] += 1000  # Moscow midnight, then a late insert for an older date.
        backdated = log(book, "2026-11-30", 7)
        response = recent_client.post(f"{URL}/{removed}/delete", json={
            "operation_id": str(uuid4()), "expected_revision": 1,
        })
        assert response.status_code == 200
        day_url = f"{URL}?day=2026-12-06"
        before_day = recent_client.get(day_url).json()
        before_export = recent_client.get("/api/export").json()

        response = recent_client.get(path, params={"limit": 2})
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        both = sorted((first, second), reverse=True)
        assert [x["id"] for x in response.json()["entries"]] == both
        assert response.json()["has_more"] is True
        limit_exact = recent_client.get(path, params={"limit": 3}).json()
        assert [x["id"] for x in limit_exact["entries"]] == both + [backdated]
        assert [x["day"] for x in limit_exact["entries"]] == ["2026-12-06", "2026-12-06", "2026-11-30"]
        assert {x["book_id"] for x in limit_exact["entries"]} == {book}
        assert {x["pages"] for x in limit_exact["entries"]} == {7, 11, 12}
        assert limit_exact["has_more"] is False
        assert recent_client.get(path).json() == limit_exact
        assert [x["id"] for x in recent_client.get(f"{URL}/books/{same_title}/recent").json()["entries"]] == [other]
        for invalid in ("0", "51", "bad"):
            assert recent_client.get(path, params={"limit": invalid}).status_code == 422
        assert recent_client.get(f"{URL}/books/not-a-uuid/recent").status_code == 422
        assert recent_client.get(day_url).json() == before_day
        after_export = recent_client.get("/api/export").json()
        assert after_export["reading_entries"] == before_export["reading_entries"]
        assert after_export["books"] == before_export["books"]
        recent_client.cookies.clear()
        assert recent_client.get(path).status_code == 401
