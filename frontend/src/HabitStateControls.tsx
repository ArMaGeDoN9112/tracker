import type { HabitState, HabitStateEntry } from './useHabitLifecycle'

export const habitStateText = { active: 'Активна', paused: 'На паузе', archived: 'В архиве' } satisfies Record<HabitState, string>

export function HabitStateControls({ entry, name, effectiveDay, locked, schedule }: {
  entry: HabitStateEntry; name: string; effectiveDay: string; locked: boolean; schedule: (status: HabitState) => void
}) {
  const future = entry.scheduled && entry.scheduled.status !== entry.today_status ? entry.scheduled : null
  const nextStatus = entry.scheduled?.status ?? entry.today_status
  const date = effectiveDay.split('-').reverse().join('.')
  return <>
    {entry.status && <p className="muted">Состояние на выбранный день: {habitStateText[entry.status]}</p>}
    {entry.status === 'archived' && entry.archived_since && <p className="muted">
      В архиве с <time dateTime={entry.archived_since}>{entry.archived_since.split('-').reverse().join('.')}</time> по Москве.
    </p>}
    {future && <p role="status">Запланировано с {date}: {habitStateText[future.status]}</p>}
    <details>
      <summary>Управление привычкой</summary>
      <p className="muted">Изменения вступят в силу с {date} (завтра по Москве). История сохранится.</p>
      <div className="habit-mark-actions" role="group" aria-label={`Состояние: ${name}`}>
        {future && <button type="button" disabled={locked} onClick={() => schedule(entry.today_status)}>Отменить изменение</button>}
        {nextStatus !== 'paused' && !(future && entry.today_status === 'paused') &&
          <button type="button" disabled={locked} onClick={() => schedule('paused')}>Поставить на паузу</button>}
        {nextStatus !== 'archived' && !(future && entry.today_status === 'archived') &&
          <button type="button" disabled={locked} onClick={() => schedule('archived')}>В архив</button>}
        {nextStatus !== 'active' && !(future && entry.today_status === 'active') &&
          <button type="button" disabled={locked} onClick={() => schedule('active')}>Возобновить</button>}
      </div>
    </details>
  </>
}
