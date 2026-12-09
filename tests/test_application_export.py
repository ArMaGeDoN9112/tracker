from contextlib import contextmanager

from diary.application.export import ExportData, ExportDiary


def test_export_reads_complete_history_with_injected_clock():
    data = ExportData(account={'id': 1, 'login': 'owner', 'created_at': 0},
                      settings={'volumes_ml': [250], 'revision': 1},
                      entries=[], schedules=[], temporary=[], products=[], meals=[], water=[], habits=[], habit_marks=[], habit_transitions=[], habit_quantities=[], books=[], reading_entries=[], reading_skips=[], walk_marks=[], exercises=[], routines=[], routine_completions=[])

    @contextmanager
    def snapshot():
        class Store:
            def read(self):
                return data
        yield Store()

    result = ExportDiary(snapshot, lambda: 1234).execute()
    assert result.exported_at == 1234
    assert result.account.login == 'owner'
    assert result.settings.volumes_ml == [250]
    assert result.entries == result.meals == result.water == result.habits == result.habit_marks == result.habit_transitions == result.habit_quantities == result.books == result.reading_entries == result.reading_skips == result.walk_marks == result.exercises == result.routines == result.routine_completions == []
