import { useEffect, useId, useRef, useState } from 'react'
import { privateFetch } from './access'

type BookReadingEntry = { id: string; book_id: string; day: string; pages: number }
type RecentReading = { entries: BookReadingEntry[]; has_more: boolean }
type HistoryState = { key: string; kind: 'error' } | { key: string; kind: 'ready'; data: RecentReading }

const monthName = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' })

function groupReadingMonths(entries: BookReadingEntry[]): Map<string, BookReadingEntry[]> {
  const groups = new Map<string, BookReadingEntry[]>()
  for (const entry of entries) {
    // day is already a Moscow calendar date, not the timestamp of the write.
    const month = entry.day.slice(0, 7)
    const group = groups.get(month)
    if (group) group.push(entry)
    else groups.set(month, [entry])
  }
  return groups
}

function ReadingMonths({ entries }: { entries: BookReadingEntry[] }) {
  return <div className="book-recent-months">
    {Array.from(groupReadingMonths(entries), ([month, rows]) => {
      const label = `${monthName.format(new Date(`${month}-01T00:00:00Z`))} ${month.slice(0, 4)}`
      return <div key={month}>
        <h4>{label}</h4>
        <ol aria-label={label} className="book-recent-entries">
          {rows.map(entry => <li key={entry.id}>
            <time dateTime={entry.day}>{entry.day.split('-').reverse().join('.')}</time>
            {' · '}{entry.pages.toLocaleString('ru-RU')} стр.
          </li>)}
        </ol>
      </div>
    })}
  </div>
}

export function BookRecentReading({ bookId, title, author, revision }: {
  bookId: string; title: string; author: string; revision: number
}) {
  const panelId = useId()
  const toggle = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const label = `Последние записи чтения: ${title} · ${author}`

  return <>
    <button type="button" className="book-status-edit" ref={toggle}
      aria-label={label} aria-expanded={open} aria-controls={open ? panelId : undefined}
      onClick={() => setOpen(current => !current)}>Последние записи чтения</button>
    {open && <RecentEntries bookId={bookId} revision={revision} panelId={panelId} label={label}
      close={() => {
        setOpen(false)
        toggle.current?.focus()
      }} />}
  </>
}

function RecentEntries({ bookId, revision, panelId, label, close }: {
  bookId: string; revision: number; panelId: string; label: string; close: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [retry, setRetry] = useState(0)
  const [state, setState] = useState<HistoryState | null>(null)
  const key = `${bookId}/${revision}/${retry}`
  const current = state?.key === key ? state : null

  useEffect(() => {
    const controller = new AbortController()
    async function read() {
      try {
        const response = await privateFetch(`/api/reading/books/${encodeURIComponent(bookId)}/recent`, {
          signal: controller.signal,
        })
        if (!response.ok) throw new Error()
        const data: RecentReading = await response.json()
        if (!Array.isArray(data.entries) || typeof data.has_more !== 'boolean'
          || data.entries.some(entry => entry.book_id !== bookId
            || typeof entry.day !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(entry.day))) throw new Error()
        if (!controller.signal.aborted) setState({ key, kind: 'ready', data })
      } catch {
        if (!controller.signal.aborted) setState({ key, kind: 'error' })
      }
    }
    void read()
    return () => controller.abort()
  }, [bookId, key])

  return <section id={panelId} aria-label={label} className="book-recent-reading">
    <h3 ref={heading} tabIndex={-1}>Последние записи чтения</h3>
    {!current && <p role="status">Загружаем записи чтения…</p>}
    {current?.kind === 'error' && <>
      <p role="status">Не удалось загрузить записи чтения.</p>
      <button type="button" className="book-status-edit" onClick={() => {
        heading.current?.focus()
        setRetry(value => value + 1)
      }}>Повторить загрузку записей</button>
    </>}
    {current?.kind === 'ready' && (current.data.entries.length === 0
      ? <p role="status">У этой книги пока нет записей чтения.</p>
      : <>
        {current.data.has_more && <p>Показана только последняя часть истории.</p>}
        <ReadingMonths entries={current.data.entries} />
      </>)}
    <button type="button" className="book-status-edit" onClick={close}>Закрыть записи</button>
  </section>
}
