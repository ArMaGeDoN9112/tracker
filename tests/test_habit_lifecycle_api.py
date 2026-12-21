from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from diary.app import create_app
from diary.domain.time import milliseconds
from test_access import ORIGIN, login
from test_entries import diary


BASE = "/api/habits"


def plan(status, day, revision=0):
    return {"operation_id": str(uuid4()), "status": status, "expected_revision": revision, "effective_day": day}


def test_lifecycle_replays_after_midnight_and_excludes_inactive_days(diary, monkeypatch):
    _, database = diary
    start = datetime(2026, 12, 6, 20, 59, 59, tzinfo=UTC)
    supply = [milliseconds(start)]
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: supply[0])
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        login(client)
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": client.get("/api/auth/csrf").json()["csrf_token"]})
        check = client.post(BASE, json={"operation_id": str(uuid4()), "name": "Синтетическая отметка", "kind": "check"}).json()["result_id"]
        quantity = client.post(BASE, json={
            "operation_id": str(uuid4()), "name": "Синтетическое количество", "kind": "quantity", "unit": "шт",
        }).json()["result_id"]
        path = f"{BASE}/{check}/lifecycle"
        qpath = f"{BASE}/{quantity}/lifecycle"
        getpath = f"{BASE}/lifecycle"
        today, tomorrow, later = "2026-12-06", "2026-12-07", "2026-12-08"
        mark = {"operation_id": str(uuid4()), "day": today, "status": "done", "expected_revision": 0}
        amount = {"operation_id": str(uuid4()), "day": today, "amount": "5"}
        assert client.post(f"{BASE}/{check}/marks", json=mark).status_code == 200
        assert client.post(f"{BASE}/{quantity}/quantities", json=amount).status_code == 200
        pause, archive = plan("paused", tomorrow), plan("archived", tomorrow)
        assert client.put(path, json=plan("paused", today)).status_code == 422
        assert client.put(path, json=pause).json()["revision"] == 1
        assert client.put(qpath, json=archive).json()["revision"] == 1
        assert client.put(path, json=plan("archived", tomorrow)).json()["code"] == "revision_conflict"
        lifecycle = client.get(getpath)
        assert lifecycle.headers["cache-control"] == "no-store"
        assert lifecycle.json()["next_effective_day"] == tomorrow
        by_id = {row["habit_id"]: row for row in lifecycle.json()["habits"]}
        assert by_id[check]["status"] == by_id[check]["today_status"] == "active"
        assert by_id[check]["scheduled"] == {"day": tomorrow, "status": "paused"}
        assert by_id[quantity]["scheduled"] == {"day": tomorrow, "status": "archived"}

        supply[0] += 1000
        assert client.put(path, json=pause).json()["replayed"] is True
        assert client.put(path, json=pause | {"status": "archived"}).json()["code"] == "operation_conflict"
        assert client.post(f"{BASE}/{check}/marks", json=mark | {"operation_id": str(uuid4()), "day": tomorrow}).status_code == 422
        assert client.post(f"{BASE}/{quantity}/quantities", json=amount | {"operation_id": str(uuid4()), "day": tomorrow}).status_code == 422
        prior = client.get(getpath, params={"day": today}).json()
        by_id = {row["habit_id"]: row for row in prior["habits"]}
        assert by_id[check]["status"] == "active" and by_id[check]["today_status"] == "paused"
        assert by_id[quantity]["status"] == "active" and by_id[quantity]["today_status"] == "archived"
        resume = plan("active", later, 1)
        assert client.put(path, json=resume).json()["revision"] == 2

        supply[0] += int(timedelta(days=1).total_seconds() * 1000)
        for day, expected in ((today, "active"), (tomorrow, "paused"), (later, "active")):
            lifecycle_rows = client.get(getpath, params={"day": day}).json()["habits"]
            assert next(row for row in lifecycle_rows if row["habit_id"] == check)["status"] == expected
        resumed_mark = mark | {"operation_id": str(uuid4()), "day": later, "status": "not_done"}
        assert client.post(f"{BASE}/{check}/marks", json=resumed_mark).status_code == 200
        summary = client.get(f"{BASE}/summary").json()
        counts = {row["habit_id"]: row for row in summary["habits"]}
        assert (counts[check]["done"], counts[check]["not_done"], counts[check]["no_record"]) == (1, 1, 0)
        assert counts[quantity]["done"] == 1 and counts[quantity]["no_record"] == 0
        assert counts[quantity]["quantity_totals"] == [{"unit": "шт", "amount": "5.00"}]
        assert [x["day"] for x in counts[check]["days"]] == [today, later]
        assert [x["day"] for x in counts[quantity]["days"]] == [today]
        recent = client.post(BASE, json={
            "operation_id": str(uuid4()), "name": "Новая синтетическая привычка", "kind": "check",
        }).json()["result_id"]
        # The date list is the denominator used by the summary UI, including
        # active days with no record but not inactive or pre-creation dates.
        for period in (7, 30):
            rows = client.get(f"{BASE}/summary", params={"days": period, "end": later}).json()["habits"]
            included = {row["habit_id"]: row for row in rows}
            assert included[recent]["days"] == [{"day": later, "status": "no_record"}]
            assert included[check]["days"] == [
                {"day": today, "status": "done"},
                {"day": later, "status": "not_done"},
            ]
            assert [x["day"] for x in included[quantity]["days"]] == [today]
            assert included[check]["paused_days"] == [tomorrow]
            assert included[quantity]["paused_days"] == included[recent]["paused_days"] == []
            for row in included.values():
                assert len(row["days"]) == row["done"] + row["not_done"] + row["no_record"]
        assert client.get(f"{BASE}/summary", params={"days": 1, "end": tomorrow}).json()["habits"] == []
        assert client.get(f"{BASE}/quantities", params={"day": today}).json()["totals"][0]["amount"] == "5.00"
        export = client.get("/api/export").json()
        assert export["schema_version"] == 19
        assert {(r["habit_id"], r["effective_day"], r["status"], r["revision"]) for r in export["habit_transitions"]} == {
            (check, tomorrow, "paused", 1), (check, later, "active", 2), (quantity, tomorrow, "archived", 1),
        }
        del client.headers["X-CSRF-Token"]
        assert client.put(path, json=resume).status_code == 403
        client.cookies.clear()
        assert client.get(getpath).status_code == 401
        assert client.put(path, json=resume).status_code == 401


def test_archive_start_uses_effective_moscow_day_and_ignores_cancelled_resume(diary, monkeypatch):
    _, database = diary
    start = datetime(2026, 12, 6, 20, 59, 59, tzinfo=UTC)
    supply = [milliseconds(start)]
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: supply[0])
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        login(client)
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": client.get("/api/auth/csrf").json()["csrf_token"]})
        ids = [
            client.post(BASE, json={"operation_id": str(uuid4()), "name": name, "kind": "check"}).json()["result_id"]
            for name in ("Архив тест А", "Архив тест Б")
        ]
        first, second = ids
        first_path = f"{BASE}/{first}/lifecycle"
        read = f"{BASE}/lifecycle"

        def dates(day=None):
            response = client.get(read, params={"day": day} if day is not None else {})
            assert response.status_code == 200
            return {item["habit_id"]: item["archived_since"] for item in response.json()["habits"]}

        assert client.put(first_path, json=plan("archived", "2026-12-07")).status_code == 200
        assert dates() == {first: None, second: None}
        supply[0] += 1000  # Midnight in Moscow.
        assert client.put(first_path, json=plan("active", "2026-12-08", 1)).status_code == 200
        assert client.put(first_path, json=plan("archived", "2026-12-08", 2)).status_code == 200
        assert client.put(f"{BASE}/{second}/lifecycle", json=plan("archived", "2026-12-08")).status_code == 200
        supply[0] += 86_400_000
        assert dates() == {first: "2026-12-07", second: "2026-12-08"}
        assert dates("2026-12-06") == {first: None, second: None}
        assert dates("2026-12-07") == {first: "2026-12-07", second: None}

        assert client.put(first_path, json=plan("active", "2026-12-09", 3)).status_code == 200
        supply[0] += 86_400_000
        assert dates() == {first: None, second: "2026-12-08"}
        assert client.put(first_path, json=plan("archived", "2026-12-10", 4)).status_code == 200
        supply[0] += 86_400_000
        assert dates() == {first: "2026-12-10", second: "2026-12-08"}
        assert dates("2026-12-08") == {first: "2026-12-07", second: "2026-12-08"}


def test_summary_keeps_one_habit_and_its_marks_across_archive_and_resume(diary, monkeypatch):
    _, database = diary
    now = datetime(2026, 12, 31, 20, 59, 59, tzinfo=UTC)
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: milliseconds(now))
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        login(client)
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": client.get("/api/auth/csrf").json()["csrf_token"]})
        name = "Синтетическая привычка после архива"
        habit = client.post(BASE, json={"operation_id": str(uuid4()), "name": name, "kind": "check"})
        assert habit.status_code == 200
        habit_id = habit.json()["result_id"]
        path = f"{BASE}/{habit_id}"

        def mark(day, status):
            return client.post(f"{path}/marks", json={
                "operation_id": str(uuid4()), "day": day, "status": status, "expected_revision": 0,
            })

        first = mark("2026-12-31", "done")
        assert first.status_code == 200
        assert client.put(f"{path}/lifecycle", json=plan("archived", "2027-01-01")).json()["revision"] == 1
        now += timedelta(days=1, seconds=1)
        assert client.put(f"{path}/lifecycle", json=plan("active", "2027-01-03", 1)).json()["revision"] == 2
        assert mark("2027-01-01", "done").status_code == 422

        now += timedelta(days=1)
        assert mark("2027-01-03", "not_done").status_code == 200
        now += timedelta(days=1)
        expected = [
            {"day": "2026-12-31", "status": "done"},
            {"day": "2027-01-03", "status": "not_done"},
            {"day": "2027-01-04", "status": "no_record"},
        ]
        for period in (7, 30):
            response = client.get(f"{BASE}/summary", params={"days": period, "end": "2027-01-04"})
            assert response.status_code == 200
            [row] = response.json()["habits"]
            assert (row["habit_id"], row["name"]) == (habit_id, name)
            assert row["days"] == expected
            assert row["paused_days"] == []
            assert (row["done"], row["not_done"], row["no_record"]) == (1, 1, 1)

        history = client.get(f"{BASE}/marks", params={"day": "2026-12-31"})
        assert history.status_code == 200
        [original] = history.json()["marks"]
        assert (original["habit_id"], original["id"], original["revision"]) == (habit_id, first.json()["result_id"], 1)
        assert [row["id"] for row in client.get(BASE).json()] == [habit_id]


def test_edit_description_on_archive_day_preserves_mark_history_and_access(diary, monkeypatch):
    _, database = diary
    now = datetime(2026, 12, 31, 20, 59, 59, tzinfo=UTC)
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: milliseconds(now))
    prior, archive = "2026-12-31", "2027-01-01"
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        login(client)
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": client.get("/api/auth/csrf").json()["csrf_token"]})
        name = "Синтетическая архивная карточка"
        creation = client.post(BASE, json={
            "operation_id": str(uuid4()), "name": name, "kind": "check", "description": "Старое описание",
        })
        assert creation.status_code == 200
        habit_id = creation.json()["result_id"]
        path = f"{BASE}/{habit_id}"

        def mark(day):
            return client.post(f"{path}/marks", json={
                "operation_id": str(uuid4()), "day": day, "status": "done", "expected_revision": 0,
            })

        def read(endpoint, day=None):
            response = client.get(f"{BASE}{endpoint}", params={"day": day} if day is not None else {})
            assert response.status_code == 200
            return response.json()

        first = mark(prior)
        assert first.status_code == 200
        scheduled = client.put(f"{path}/lifecycle", json=plan("archived", archive))
        assert scheduled.status_code == 200
        now += timedelta(seconds=1)
        [original] = read("")
        historical = read("/marks", prior)
        [prior_mark] = historical["marks"]
        assert (prior_mark["id"], prior_mark["habit_id"], prior_mark["status"]) == (
            first.json()["result_id"], habit_id, "done",
        )
        archived_marks = read("/marks", archive)
        assert archived_marks["marks"] == []
        prior_state, archived_state = read("/lifecycle", prior), read("/lifecycle", archive)
        assert prior_state["habits"][0]["status"] == "active"
        assert archived_state["today"] == archive
        assert archived_state["habits"][0]["status"] == "archived"
        assert archived_state["habits"][0]["archived_since"] == archive

        description = "Новое описание без изменения истории"
        edited = client.put(f"{path}/metadata", json={
            "operation_id": str(uuid4()), "name": name, "description": description,
            "expected_revision": original["revision"],
        })
        assert edited.status_code == 200
        assert read("") == [original | {"description": description, "revision": original["revision"] + 1}]
        assert mark(archive).status_code == 422
        assert read("/marks", prior) == historical
        assert read("/marks", archive) == archived_marks
        assert read("/lifecycle", prior) == prior_state
        assert read("/lifecycle", archive) == archived_state


def test_month_summary_keeps_active_day_between_two_pauses(diary, monkeypatch):
    _, database = diary
    now = datetime(2026, 12, 30, 9, tzinfo=UTC)
    monkeypatch.setattr("diary.bootstrap.now_ms", lambda: milliseconds(now))
    first, between, end = "2026-12-30", "2027-01-02", "2027-01-05"
    paused_days = ["2026-12-31", "2027-01-01", "2027-01-03", "2027-01-04"]
    with TestClient(create_app(database, ORIGIN), base_url=ORIGIN) as client:
        login(client)
        client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": client.get("/api/auth/csrf").json()["csrf_token"]})
        name = "Синтетическая привычка между паузами"
        created = client.post(BASE, json={"operation_id": str(uuid4()), "name": name, "kind": "check"})
        assert created.status_code == 200
        habit_id = created.json()["result_id"]
        path = f"{BASE}/{habit_id}"

        def schedule(day, status, revision):
            response = client.put(f"{path}/lifecycle", json=plan(status, day, revision - 1))
            assert response.status_code == 200
            assert response.json()["revision"] == revision

        def mark(day, status="done"):
            return client.post(f"{path}/marks", json={
                "operation_id": str(uuid4()), "day": day, "status": status, "expected_revision": 0,
            })

        assert mark(first, "not_done").status_code == 200
        schedule(paused_days[0], "paused", 1)
        now += timedelta(days=2)
        schedule(between, "active", 2)
        now += timedelta(days=1)
        middle_mark = mark(between)
        assert middle_mark.status_code == 200
        schedule(paused_days[2], "paused", 3)
        now += timedelta(days=2)
        schedule(end, "active", 4)
        now += timedelta(days=1)

        for day in [first, between, end, *paused_days]:
            lifecycle = client.get(f"{BASE}/lifecycle", params={"day": day})
            assert lifecycle.status_code == 200
            [state] = lifecycle.json()["habits"]
            assert state["habit_id"] == habit_id
            assert state["status"] == ("paused" if day in paused_days else "active")
            if day in paused_days:
                assert mark(day).status_code == 422

        response = client.get(f"{BASE}/summary", params={"days": 30, "end": end})
        assert response.status_code == 200
        summary = response.json()
        assert (summary["start"], summary["end"]) == ("2026-12-07", end)
        [row] = summary["habits"]
        assert (row["habit_id"], row["name"]) == (habit_id, name)
        assert (row["done"], row["not_done"], row["no_record"]) == (1, 1, 1)
        assert row["paused_days"] == paused_days
        assert row["days"] == [
            {"day": first, "status": "not_done"},
            {"day": between, "status": "done"},
            {"day": end, "status": "no_record"},
        ]
        response = client.get(f"{BASE}/marks", params={"day": between})
        assert response.status_code == 200
        [saved] = response.json()["marks"]
        assert (saved["habit_id"], saved["id"], saved["status"], saved["revision"]) == (
            habit_id, middle_mark.json()["result_id"], "done", 1,
        )
