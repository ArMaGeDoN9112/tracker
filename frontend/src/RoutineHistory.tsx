import { useEffect, useRef, useState } from 'react'
import { privateFetch } from './access'
import { ActivitySummaryRange, activityStart } from './ActivitySummaryRange'
import { RoutineSnapshot, parseRoutineSnapshot, type RoutineSnapshotData } from './RoutineSnapshot'

type Entry = { id: string; day: string; minutes: number | null }
type Read<T> = { key: string; data: T } | { key: string; error: true }
const days = 7

function isEntry(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null
    && 'id' in value && typeof value.id === 'string' && value.id !== ''
    && 'day' in value && typeof value.day === 'string' && activityStart(value.day, days) !== null
    && 'minutes' in value && (value.minutes === null || (typeof value.minutes === 'number'
      && Number.isSafeInteger(value.minutes) && value.minutes >= 1 && value.minutes <= 1440))
}

export function RoutineHistory({ routineId, currentName, variant, day, version, jumpLocked, onJump }: {
  routineId: string; currentName: string; variant?: string; day: string; version: string
  jumpLocked: boolean; onJump: (day: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Read<Entry[]> | null>(null)
  const trigger = useRef<HTMLElement>(null)
  const start = activityStart(day, days)
  const key = `${routineId}/${day}/${version}/${attempt}`
  const current = result?.key === key ? result : null
  const path = `/api/activity/routines/${encodeURIComponent(routineId)}`

  useEffect(() => {
    if (!open || start === null) return
    const controller = new AbortController()
    async function read() {
      try {
        const response = await privateFetch(`${path}/completions?end=${encodeURIComponent(day)}&days=${days}`,
          { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data = await response.json()
        const entries: unknown = data?.completions
        if (start === null || data?.routine_id !== routineId || data.start !== start || data.end !== day
          || !Array.isArray(entries) || entries.length > days || !entries.every(isEntry)
          || entries.some(({ day: date }, index) => date < start || date > day
            || (index > 0 && entries[index - 1].day <= date))
          || new Set(entries.map(entry => entry.id)).size !== entries.length) throw new Error()
        if (!controller.signal.aborted) setResult({ key, data: entries })
      } catch {
        if (!controller.signal.aborted) setResult({ key, error: true })
      }
    }
    void read()
    return () => controller.abort()
  }, [open, start, key, day, path, routineId])

  return <details onToggle={event => {
    if (event.target !== event.currentTarget) return
    const next = event.currentTarget.open
    if (next && !open) setAttempt(value => value + 1)
    setOpen(next)
  }}><summary ref={trigger}>История выполнений</summary>
    {open && <div role="group" aria-label="История выполнений">
      {variant && <p className="muted">Комплекс: <strong>{currentName}</strong> · {variant} (текущий состав)</p>}
      {start !== null && <ActivitySummaryRange start={start} end={day} />}
      {start === null || (current && 'error' in current) ? <>
        <p role="alert" className="error">Не удалось загрузить историю выполнений.</p>
        <button type="button" className="secondary" onClick={() => {
          trigger.current?.focus()
          setAttempt(value => value + 1)
        }}>Повторить загрузку истории</button>
      </> : !current ? <p role="status">Загружаем историю выполнений…</p>
        : current.data.length === 0 ? <p role="status">За этот период выполнений нет.</p>
        : <ol aria-label="Недавние выполнения">{current.data.map(entry =>
          <li key={entry.id}>
            <HistoryEntry entry={entry} routineId={routineId} currentName={currentName} path={path} />
            {entry.day !== day && <button type="button" className="secondary" disabled={jumpLocked}
              aria-label={`Открыть день ${dateLabel(entry.day)}`} onClick={() => onJump(entry.day)}>Открыть день</button>}
          </li>)}</ol>}
    </div>}
  </details>
}

const dateLabel = (day: string) => day.split('-').reverse().join('.')

function HistoryEntry({entry, routineId, currentName, path}: {entry: Entry; routineId: string; currentName: string; path: string}) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<Read<RoutineSnapshotData | null> | null>(null)
  const [attempt, setAttempt] = useState(0)
  const trigger = useRef<HTMLElement>(null)
  const {id, day, minutes} = entry
  const key = `${routineId}/${day}/${id}/${attempt}`
  const current = result?.key === key ? result : null
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    async function read() {
      try {
        const response = await privateFetch(`${path}/completion?day=${encodeURIComponent(day)}`,
          { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data = await response.json()
        if (data?.day !== day || data.routine_id !== routineId) throw new Error()
        // The listed completion may have been cancelled or replaced while open.
        const snapshot = data.completion?.id === id ? parseRoutineSnapshot(data.completion.snapshot, routineId) : null
        if (!controller.signal.aborted) setResult({ key, data: snapshot })
      } catch {
        if (!controller.signal.aborted) setResult({ key, error: true })
      }
    }
    void read()
    return () => controller.abort()
  }, [open, key, id, day, path, routineId])

  return <details onToggle={event => {
    if (event.target !== event.currentTarget) return
    const next = event.currentTarget.open
    if (next && !open) setAttempt(value => value + 1)
    setOpen(next)
  }}><summary ref={trigger}>
    <time dateTime={day}>{dateLabel(day)}</time>
    {' · '}{minutes === null ? 'Длительность не указана' : `${minutes} мин`}
  </summary>
    {open && (!current ? <p role="status">Загружаем сохранённый состав…</p>
      : 'error' in current ? <>
        <p role="alert" className="error">Не удалось загрузить сохранённый состав.</p>
        <button type="button" className="secondary" onClick={() => {
          trigger.current?.focus()
          setAttempt(value => value + 1)
        }}>Повторить загрузку состава</button>
      </> : <RoutineSnapshot snapshot={current.data} currentName={currentName} />)}
  </details>
}
