import { useEffect, useRef, useState } from 'react'
import { privateFetch } from './access'
import { habitNameSearchKey } from './habitSearch'
import { adjacentDay } from './trackingDate'

type Status = 'done' | 'not_done' | 'no_record'
type HabitSummaryDay = { day: string; status: Status }
type HabitSummaryItem = {
  habit_id: string; name: string; kind: 'check' | 'quantity'; done: number; not_done: number; no_record: number; days: HabitSummaryDay[]
  paused_days?: string[]
  unit?: string | null
  quantity_totals?: { unit: string; amount: string }[]
}
type Summary = { start: string; end: string; habits: HabitSummaryItem[] }
type SummaryState = { key: string; state: 'ready'; data: Summary } | { key: string; state: 'error' }

const labels: Record<Status | 'excluded', { text: string; mark: string }> = {
  done: { text: 'Выполнено', mark: '✓' },
  not_done: { text: 'Не выполнено', mark: '×' },
  no_record: { text: 'Нет записи', mark: '○' },
  excluded: { text: 'День не учитывается', mark: '—' },
}

function displayDate(day: string) {
  return day.split('-').reverse().join('.')
}

const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']

function periodDates(start: string, end: string, limit: number) {
  const dates: string[] = []
  for (let cursor = start; cursor <= end && dates.length < limit; cursor = adjacentDay(cursor, 1)) {
    dates.push(cursor)
    if (cursor === end) break
  }
  return dates
}

export function HabitSummary({ day, version, dayLocked, openDay }: {
  day: string; version: string; dayLocked: boolean; openDay: (day: string) => boolean
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<HabitSummaryItem['kind'] | 'all'>('all')
  const [onlyRecorded, setOnlyRecorded] = useState(false)
  const searchField = useRef<HTMLInputElement>(null)
  const [days, setDays] = useState(7)
  const [weeklyGrid, setWeeklyGrid] = useState(false)
  const [calendarGrid, setCalendarGrid] = useState(false)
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
  const query = habitNameSearchKey(search)
  const matchesNameAndKind = (item: HabitSummaryItem) => (kind === 'all' || item.kind === kind)
    && (!query || habitNameSearchKey(item.name).includes(query))
  const matches = (item: HabitSummaryItem) => matchesNameAndKind(item)
    && (!onlyRecorded || item.done > 0 || item.not_done > 0)
  const activeFilters = Boolean(query || kind !== 'all' || onlyRecorded)
  const filteredCount = activeFilters && current?.state === 'ready' && current.data.habits.length > 0
    ? { matches: current.data.habits.filter(matches).length, total: current.data.habits.length }
    : null
  const noRecordsInMatches = onlyRecorded && filteredCount?.matches === 0
    && current?.state === 'ready' && current.data.habits.some(matchesNameAndKind)
  const monthly = days === 30
  const grid = monthly ? calendarGrid : weeklyGrid
  const setGrid = monthly ? setCalendarGrid : setWeeklyGrid
  const dates = grid && current?.state === 'ready' ? periodDates(current.data.start, current.data.end, days) : []
  const weekStart = !monthly ? dates[0] : undefined
  const weekEnd = !monthly ? dates[dates.length - 1] : undefined
  const firstColumn = monthly && dates.length ? (new Date(`${dates[0]}T12:00:00Z`).getUTCDay() + 6) % 7 + 1 : 1
  const navigateDay = (date: string) => {
    if (!dayLocked && openDay(date)) setOpen(false)
  }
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
        <div className="habit-mark-actions" role="group" aria-label="Вид разбивки по дням">
          <button type="button" aria-pressed={!grid} onClick={() => setGrid(false)}>Список</button>
          <button type="button" aria-pressed={grid} onClick={() => setGrid(true)}>{monthly ? 'Календарь' : 'Неделя'}</button>
        </div>
        <div className="habit-summary-search">
          <label htmlFor="habit-summary-search">Поиск по названию в сводке</label>
          <div className="habit-mark-actions">
            <input id="habit-summary-search" ref={searchField} type="search" autoComplete="off"
              value={search} onChange={event => setSearch(event.currentTarget.value)} />
            {search && <button type="button" onClick={() => {
              setSearch('')
              searchField.current?.focus()
            }}>Очистить поиск в сводке</button>}
          </div>
          <label htmlFor="habit-summary-kind">Тип привычки в сводке</label>
          <select id="habit-summary-kind" value={kind} onChange={event => {
            const value = event.currentTarget.value
            if (value === 'all' || value === 'check' || value === 'quantity') setKind(value)
          }}>
            <option value="all">Все</option>
            <option value="check">Отметки</option>
            <option value="quantity">Количество</option>
          </select>
          <div className="habit-mark-actions">
            <button type="button" aria-pressed={onlyRecorded} onClick={() => setOnlyRecorded(value => !value)}>
              Только с записями за период
            </button>
          </div>
          <div className="muted" role="status">
            {filteredCount && <>
              <p>Совпадений: {filteredCount.matches.toLocaleString('ru-RU')} из {filteredCount.total.toLocaleString('ru-RU')}.</p>
              {filteredCount.matches === 0 && <p>{
                noRecordsInMatches ? 'У подходящих привычек нет записей за этот период.'
                  : kind === 'all' ? 'В сводке нет привычок с таким названием.'
                  : query ? 'В сводке нет привычок с таким названием и типом.'
                    : 'В сводке нет привычек этого типа.'
              }</p>}
            </>}
          </div>
          {filteredCount?.matches === 0 && <button type="button" onClick={() => {
            setSearch('')
            setKind('all')
            setOnlyRecorded(false)
            searchField.current?.focus()
          }}>Сбросить фильтры сводки</button>}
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
          {current.data.habits.length > 0 && <p className="muted habit-summary-range">
            Дни до создания привычки, во время паузы и в архиве не учитываются.
          </p>}
          {grid && current.data.habits.length > 0 && <ul className="habit-summary-legend" role="list"
            aria-label="Обозначения календаря привычек">
            {Object.values(labels).map(({ text, mark }) => <li key={text}>
              <span className="habit-summary-symbol" aria-hidden="true">{mark}</span>
              <span>{text}</span>
            </li>)}
          </ul>}
          {current.data.habits.length === 0
            ? <p className="muted" role="status">В этом периоде нет привычек для сводки.</p>
            : <ul className="habit-summary-list" aria-label="Итоги по привычкам">
              {current.data.habits.map(item => {
                const weekRangeId = weekStart && weekEnd ? `habit-week-range-${item.habit_id}` : undefined
                const unit = item.kind === 'quantity' ? item.unit : null
                const stateByDay = grid ? new Map(item.days.map(date => [date.day, date.status])) : null
                const pausedDays = grid ? new Set(item.paused_days) : null
                return <li key={item.habit_id} hidden={!matches(item)}>
                  <div className="habit-summary-title">
                    <strong>{item.name}</strong>
                    {unit && <span className="muted"> · {unit}</span>}
                  </div>
                  <div className="habit-summary-counts">
                    <span>Учтено дней: {item.days.length}</span>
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
                    <summary aria-label={unit ? `По дням: ${item.name}, ${unit}` : undefined}
                      aria-describedby={weekRangeId}>По дням</summary>
                    {stateByDay ? <>
                      {weekStart && weekEnd && <p id={weekRangeId} className="muted habit-summary-range">
                        Дни сетки: <time dateTime={weekStart}>{displayDate(weekStart)}</time>
                        {' – '}<time dateTime={weekEnd}>{displayDate(weekEnd)}</time>
                      </p>}
                      {monthly && <div className="habit-summary-week habit-summary-weekdays" aria-hidden="true">
                        {weekdays.map(weekday => <span key={weekday}>{weekday}</span>)}
                      </div>}
                      <ul className="habit-summary-week" aria-label={`${monthly ? 'Календарь' : 'Неделя'}: ${item.name}`}>
                        {dates.map((date, index) => {
                          const status = stateByDay.get(date)
                          const excludedLabel = pausedDays?.has(date)
                            ? 'пауза, день не учитывается' : labels.excluded.text.toLowerCase()
                          const fullDate = displayDate(date)
                          const shortDate = <time dateTime={date}>{fullDate.slice(0, 5)}</time>
                          return <li key={date} data-state={status ?? 'excluded'}
                            style={monthly && index === 0 ? { gridColumnStart: firstColumn } : undefined}>
                            {status ? <button type="button" disabled={dayLocked}
                              aria-label={`Открыть день привычки ${fullDate}: ${labels[status].text}`}
                              onClick={() => navigateDay(date)}>
                              {shortDate}<span aria-hidden="true">{labels[status].mark}</span>
                            </button> : <span className="habit-summary-excluded" aria-label={`${fullDate}: ${excludedLabel}`}
                              role="img">{shortDate}<span aria-hidden="true">{labels.excluded.mark}</span></span>}
                          </li>
                        })}
                      </ul>
                    </> : <ul className="habit-summary-days" aria-label={`Дни: ${item.name}`}>
                      {item.days.map(date => <li key={date.day} data-state={date.status}>
                        <button type="button" disabled={dayLocked} aria-label={`Открыть день привычки ${displayDate(date.day)}`}
                          onClick={() => navigateDay(date.day)}>
                          <time dateTime={date.day}>{displayDate(date.day).slice(0, 5)}</time>
                        </button>
                        <span className="habit-summary-symbol" aria-hidden="true">{labels[date.status].mark}</span>
                        <span>{labels[date.status].text}</span>
                      </li>)}
                    </ul>}
                  </details>
                </li>
              })}
            </ul>}
        </>}
      </>}
    </div>
  </section>
}
