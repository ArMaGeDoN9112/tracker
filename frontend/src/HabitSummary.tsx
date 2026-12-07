import { useEffect, useState } from 'react'
import { privateFetch } from './access'

type Status = 'done' | 'not_done' | 'no_record'
type HabitSummaryDay = { day: string; status: Status }
type HabitSummaryItem = {
  habit_id: string; name: string; kind: 'check' | 'quantity'; done: number; not_done: number; no_record: number; days: HabitSummaryDay[]
  quantity_totals?: { unit: string; amount: string }[]
}
type Summary = { start: string; end: string; habits: HabitSummaryItem[] }
type SummaryState = { key: string; state: 'ready'; data: Summary } | { key: string; state: 'error' }

const labels: Record<Status, { text: string; mark: string }> = {
  done: { text: 'Выполнено', mark: '✓' },
  not_done: { text: 'Не выполнено', mark: '×' },
  no_record: { text: 'Нет записи', mark: '○' },
}

function displayDate(day: string) {
  return day.split('-').reverse().join('.')
}

export function HabitSummary({ day, version, dayLocked, openDay }: {
  day: string; version: string; dayLocked: boolean; openDay: (day: string) => boolean
}) {
  const [open, setOpen] = useState(false)
  const [days, setDays] = useState(7)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<SummaryState | null>(null)
  const key = `${day}/${days}/${version}/${attempt}`

  useEffect(() => {
    if (!open || !day) return
    const controller = new AbortController()
    async function read() {
      try {
        const query = new URLSearchParams({ days: String(days), end: day })
        const response = await privateFetch(`/api/habits/summary?${query}`, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data: Summary = await response.json()
        if (!controller.signal.aborted) setResult({ key, state: 'ready', data })
      } catch {
        if (!controller.signal.aborted) setResult({ key, state: 'error' })
      }
    }
    void read()
    return () => controller.abort()
  }, [open, day, days, key])

  const current = result?.key === key ? result : null
  return <section className="habit-summary" aria-label="Сводка привычек">
    <button type="button" aria-expanded={open} aria-controls="habit-summary-content" onClick={() => {
      if (!open) setAttempt(value => value + 1)
      setOpen(!open)
    }}>Сводка привычек</button>
    <div id="habit-summary-content" hidden={!open}>
      {open && <>
        <div className="habit-mark-actions" role="group" aria-label="Длина периода">
          {[7, 30].map(period => <button key={period} type="button" aria-pressed={days === period}
            onClick={() => setDays(period)}>{period === 7 ? '7 дней' : '30 дней'}</button>)}
        </div>
        {!current && <p role="status">Загружаем сводку…</p>}
        {current?.state === 'error' && <>
          <p role="alert" className="error">Не удалось загрузить сводку.</p>
          <button type="button" onClick={() => setAttempt(value => value + 1)}>Повторить загрузку сводки</button>
        </>}
        {current?.state === 'ready' && <>
          <p className="muted habit-summary-range">
            Период по Москве: <time dateTime={current.data.start}>{displayDate(current.data.start)}</time>
            {' – '}<time dateTime={current.data.end}>{displayDate(current.data.end)}</time>
          </p>
          {current.data.habits.length === 0
            ? <p className="muted">В этот период привычек ещё не было.</p>
            : <ul className="habit-summary-list" aria-label="Итоги по привычкам">
              {current.data.habits.map(item => <li key={item.habit_id}>
                <strong>{item.name}</strong>
                <div className="habit-summary-counts">
                  <span>Выполнено: {item.done}</span>
                  <span>Не выполнено: {item.not_done}</span>
                  <span>Нет записи: {item.no_record}</span>
                </div>
                {item.kind === 'quantity' && item.quantity_totals !== undefined && <p className="habit-summary-range">
                  {item.quantity_totals.length
                    ? `За период: ${item.quantity_totals.map(total => `${total.amount.replace('.', ',')} ${total.unit}`).join(' · ')}`
                    : 'За период нет количественных записей.'}
                </p>}
                <details>
                  <summary>По дням</summary>
                  <ul className="habit-summary-days" aria-label={`Дни: ${item.name}`}>
                    {item.days.map(date => <li key={date.day} data-state={date.status}>
                      <button type="button" disabled={dayLocked} aria-label={`Открыть день привычки ${displayDate(date.day)}`}
                        onClick={() => { if (openDay(date.day)) setOpen(false) }}>
                        <time dateTime={date.day}>{displayDate(date.day).slice(0, 5)}</time>
                      </button>
                      <span className="habit-summary-symbol" aria-hidden="true">{labels[date.status].mark}</span>
                      <span>{labels[date.status].text}</span>
                    </li>)}
                  </ul>
                </details>
              </li>)}
            </ul>}
        </>}
      </>}
    </div>
  </section>
}
