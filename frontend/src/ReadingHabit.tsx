import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { privateFetch } from './access'
import { ReadingSummary, type ReadingBookFilter } from './ReadingSummary'

type ReadingTotal = { day: string; total_pages: number; status: 'done' | 'not_done' | 'no_record'; skip_revision: number }
type SkipWrite = { operation_id: string; day: string; skipped: boolean; expected_revision: number }
type State = { key: string; kind: 'error' } | { key: string; kind: 'ready'; data: ReadingTotal }

export function ReadingHabit({ day, refreshVersion, csrfToken, onLockChange, openBooks, dayLocked, openDay, readingBookFilter, onReadingBookFilter }: {
  readingBookFilter: ReadingBookFilter | null; onReadingBookFilter: (filter: ReadingBookFilter | null) => void
  day: string; refreshVersion: number; csrfToken: () => Promise<string>
  dayLocked: boolean; openDay: (day: string) => boolean
  onLockChange: (locked: boolean) => void; openBooks: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  const [result, setResult] = useState<State | null>(null)
  const [retry, setRetry] = useState(0)
  const [pending, setPending] = useState<SkipWrite | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<{ day: string; text: string } | null>(null)
  const busy = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const key = `${day}/${refreshVersion}/${retry}`
  const current = result?.key === key ? result : null

  useEffect(() => {
    if (!day) return
    const controller = new AbortController()
    async function read() {
      try {
        const response = await privateFetch(`/api/reading?day=${encodeURIComponent(day)}`, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data: ReadingTotal = await response.json()
        if (data.day !== day) throw new Error()
        if (!controller.signal.aborted) setResult({ key, kind: 'ready', data })
      } catch {
        if (!controller.signal.aborted) setResult({ key, kind: 'error' })
      }
    }
    void read()
    return () => controller.abort()
  }, [day, key])

  async function send(input: SkipWrite) {
    if (busy.current) return
    busy.current = true
    onLockChange(true)
    setSaving(true)
    setError(null)
    let retryWrite = pending !== null
    try {
      const csrf = await csrfToken()
      retryWrite = true
      const response = await privateFetch('/api/reading/skip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(input),
      })
      if (response.ok || response.status === 409 || response.status === 422) {
        retryWrite = false
        setRetry(value => value + 1)
        if (!response.ok) {
          setError({ day: input.day, text: 'Итог чтения изменился. Проверьте обновлённую отметку.' })
        }
      } else {
        throw new Error()
      }
    } catch {
      setError({ day: input.day, text: retryWrite
        ? 'Не удалось подтвердить отметку чтения. Повторите сохранение.'
        : 'Не удалось подключиться. Попробуйте ещё раз.' })
    } finally {
      setPending(retryWrite ? input : null)
      setSaving(false)
      onLockChange(retryWrite)
      busy.current = false
    }
  }

  return <section className="reading-habit" aria-labelledby="reading-habit-heading">
    <h3 id="reading-habit-heading" ref={heading} tabIndex={-1}>Чтение</h3>
    {!current && <p role="status">Загружаем итог чтения…</p>}
    {current?.kind === 'error' && <>
      <p className="error" role="alert">Не удалось загрузить итог чтения.</p>
      <button type="button" onClick={() => setRetry(value => value + 1)}>Повторить загрузку итога чтения</button>
    </>}
    {current?.kind === 'ready' && <p role="status">
      {current.data.status === 'done'
        ? `Выполнено · ${current.data.total_pages.toLocaleString('ru-RU')} стр.`
        : current.data.status === 'not_done' ? 'Не выполнено' : 'Нет записи'}
    </p>}
    {error?.day === day && <p className="error" role="alert">{error.text}</p>}
    <div className="reading-habit-actions">
      {pending
        ? <button type="button" disabled={saving} onClick={() => void send(pending)}>Повторить отметку чтения</button>
        : current?.kind === 'ready' && current.data.status !== 'done' && <button type="button" disabled={saving}
          onClick={() => void send({
            operation_id: crypto.randomUUID(), day: current.data.day,
            skipped: current.data.status === 'no_record', expected_revision: current.data.skip_revision,
          })}>{current.data.status === 'no_record' ? 'Не читал' : 'Снять отметку чтения'}</button>}
      <a className="panel-link" href="?section=books" onClick={openBooks}>Открыть книги</a>
    </div>
    <ReadingSummary day={day} version={key}
      emptyDay={current?.kind === 'ready' && current.data.status === 'no_record' && current.data.total_pages === 0} dayLocked={dayLocked} readingBookFilter={readingBookFilter}
      onReadingBookFilter={onReadingBookFilter} openDay={nextDay => {
      if (!openDay(nextDay)) return false
      heading.current?.focus()
      return true
    }} />
  </section>
}
