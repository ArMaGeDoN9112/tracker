import { useEffect, useId, useState } from 'react'
import { privateFetch } from './access'
import { bookStatuses, type BookDetails } from './bookDetails'

type Status = 'done' | 'not_done' | 'no_record'
export type ReadingBookFilter = { day: string; bookId: string }
type BookTotal = { book_id: string; pages: number }
type SummaryBook = BookDetails & { id: string }
type BookLabels = { kind: 'loading' | 'error' } | { kind: 'ready'; books: Map<string, SummaryBook> }
type ReadingPeriod = {
  start: string; end: string; total_pages: number; done: number; not_done: number; no_record: number
  days: { day: string; pages: number; status: Status }[]
  book_totals?: BookTotal[]
}
type Result = { key: string; data: ReadingPeriod } | { key: string; data: null }

const formatDate = (date: string) => date.split('-').reverse().join('.')
const pages = (total: number) => total.toLocaleString('ru-RU')

function ReadingSummaryRange({ start, end }: Pick<ReadingPeriod, 'start' | 'end'>) {
  const compact = start.slice(0, 7) === end.slice(0, 7)
  return <p className="muted habit-summary-range">
    Период по Москве: <time dateTime={start}>{compact ? <>
      <span aria-hidden="true">{start.slice(8)}</span>
      <span className="sr-only">{formatDate(start)}</span>
    </> : formatDate(start)}</time>
    {' – '}<time dateTime={end}>{formatDate(end)}</time>
    {' · обе даты включены'}
  </p>
}

function PeriodBookTotals({ totals, filterBookId, setFilterBookId }: {
  totals: BookTotal[]; filterBookId: string; setFilterBookId: (id: string) => void
}) {
  const [labels, setLabels] = useState<BookLabels>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const filterId = useId()
  const [openBookId, setOpenBookId] = useState<string | null>(null)
  const cardPrefix = useId()
  const hasBooks = totals.length > 0

  useEffect(() => {
    if (!hasBooks) return
    const controller = new AbortController()
    async function read() {
      try {
        const response = await privateFetch('/api/books', { signal: controller.signal })
        if (!response.ok) throw new Error()
        const books: SummaryBook[] = await response.json()
        const byId = new Map(books.map(book => [book.id, book]))
        if (!controller.signal.aborted) setLabels({ kind: 'ready', books: byId })
      } catch {
        if (!controller.signal.aborted) setLabels({ kind: 'error' })
      }
    }
    void read()
    return () => controller.abort()
  }, [hasBooks, attempt])

  if (!hasBooks) return <p className="muted">За этот период нет записей по книгам.</p>
  if (labels.kind === 'loading') return <p role="status">Загружаем названия книг…</p>
  if (labels.kind !== 'ready') return <>
    <p role="alert" className="error">Не удалось загрузить названия книг.</p>
    <button type="button" onClick={() => {
      setLabels({ kind: 'loading' })
      setAttempt(value => value + 1)
    }}>Повторить загрузку названий книг</button>
  </>
  // Sort a copy; equal totals retain the API’s stable order.
  const ordered = [...totals].sort((a, b) => b.pages - a.pages)
  const choices = ordered.flatMap(total => {
    const book = labels.books.get(total.book_id)
    return book ? [book] : []
  })
  const selected = choices.some(book => book.id === filterBookId) ? filterBookId : ''
  const visible = selected ? ordered.filter(total => total.book_id === selected) : ordered
  const outsidePeriod = filterBookId !== '' && !ordered.some(total => total.book_id === filterBookId)
  return <>
    {ordered.length > 1 && choices.length > 0 && <>
      <label htmlFor={filterId}>Фильтр итогов по книге</label>
      <select id={filterId} value={selected} onChange={event => {
        setFilterBookId(event.currentTarget.value)
        setOpenBookId(null)
      }}>
        <option value="">Все книги</option>
        {choices.map(book => <option key={book.id} value={book.id}>{book.title} · {book.author}</option>)}
      </select>
      <p className="muted hint" aria-live="polite">
        Показано книг: {pages(visible.length)} из {pages(ordered.length)}.
      </p>
    </>}
    {outsidePeriod && <p className="muted hint" aria-live="polite">
      В этом периоде нет записей по выбранной книге. Показаны все книги с чтением.
    </p>}
    <ul className="habit-summary-list reading-book-totals" role="list" aria-label="Страницы по книгам за период">
      {visible.map(total => {
        const book = labels.books.get(total.book_id)
        const expanded = Boolean(book && book.id === openBookId)
        const cardId = `${cardPrefix}-${total.book_id}`
        return <li key={total.book_id}>
          {book ? <button className="reading-book-total-title reading-book-toggle" type="button"
            aria-label={`Карточка книги: ${book.title} · ${book.author}`}
            aria-expanded={expanded} aria-controls={cardId}
            onClick={() => setOpenBookId(expanded ? null : book.id)}>
            {book.title} · {book.author}:
          </button> : <span className="reading-book-total-title">Название книги недоступно:</span>}
          {' '}<span className="reading-book-total-pages">{pages(total.pages)} стр.</span>
          {book && <div id={cardId} className="reading-book-preview" hidden={!expanded}>
            {expanded && <dl>
              <dt>Статус</dt><dd>{bookStatuses[book.status]}</dd>
              <dt>Страниц в книге</dt><dd>{book.total_pages === null ? 'Не указано' : pages(book.total_pages)}</dd>
            </dl>}
          </div>}
        </li>
      })}
    </ul>
  </>
}

export function ReadingSummary({ day, version, emptyDay, dayLocked, openDay, readingBookFilter, onReadingBookFilter }: {
  readingBookFilter: ReadingBookFilter | null; onReadingBookFilter: (filter: ReadingBookFilter | null) => void
  day: string; version: string; emptyDay: boolean; dayLocked: boolean; openDay: (day: string) => boolean
}) {
  const [open, setOpen] = useState(false)
  const [showBooks, setShowBooks] = useState(false)
  const [daysOpenedFor, setDaysOpenedFor] = useState<string | null>(null)
  const [onlyReadingDays, setOnlyReadingDays] = useState(false)
  const [recentDaysFirst, setRecentDaysFirst] = useState(false)
  const daysId = useId()
  const [duration, setDuration] = useState(7)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result | null>(null)
  const key = `${version}/${duration}/${attempt}`
  const current = result?.key === key ? result : null
  const summaryDays = current?.data?.days ?? []
  const selectedDay = summaryDays.find(entry => entry.day === day)
  const showEmptyDayHint = emptyDay && selectedDay?.status === 'no_record' && selectedDay.pages === 0
  const confirmedBookTotals = current?.data?.book_totals
  const readBookCount = Array.isArray(confirmedBookTotals)
    ? new Set(confirmedBookTotals.map(book => book.book_id)).size
    : null
  const matchingDays = onlyReadingDays ? summaryDays.filter(entry => entry.status === 'done') : summaryDays
  // The API returns chronological order; reverse a copy so toggling never mutates the response.
  const visibleDays = recentDaysFirst ? [...matchingDays].reverse() : matchingDays

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    async function read() {
      try {
        const query = new URLSearchParams({ days: String(duration), end: day })
        const response = await privateFetch(`/api/reading/summary?${query}`, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data: ReadingPeriod = await response.json()
        if (data.end !== day) throw new Error()
        if (!controller.signal.aborted) setResult({ key, data })
      } catch {
        if (!controller.signal.aborted) setResult({ key, data: null })
      }
    }
    void read()
    return () => controller.abort()
  }, [open, day, duration, key])

  return <section className="reading-period" aria-label="Сводка чтения">
    <button type="button" aria-expanded={open} aria-controls="reading-period-content" onClick={() => {
      if (!open) setAttempt(value => value + 1)
      setShowBooks(false)
      setDaysOpenedFor(null)
      setOpen(!open)
    }}>Сводка чтения</button>
    <div id="reading-period-content" hidden={!open}>
      {open && <>
        <div className="habit-mark-actions" role="group" aria-label="Период чтения">
          {[7, 30].map(period => <button key={period} type="button" aria-pressed={duration === period}
            onClick={() => setDuration(period)}>{period} дней</button>)}
        </div>
        {!current && <p role="status">Загружаем сводку чтения…</p>}
        {current && !current.data && <>
          <p role="alert" className="error">Не удалось загрузить сводку чтения.</p>
          <button type="button" onClick={() => setAttempt(value => value + 1)}>Повторить загрузку сводки чтения</button>
        </>}
        {current?.data && <>
          <ReadingSummaryRange start={current.data.start} end={current.data.end} />
          <div className="reading-period-totals">
            <p role="status">Всего: {pages(current.data.total_pages)} стр.</p>
            <span>Дни с чтением: {pages(current.data.done)}</span>
          </div>
          {showEmptyDayHint && current.data.total_pages > 0 && <p className="muted hint">
            За <time dateTime={day}>{formatDate(day)}</time> записей нет. Итог относится ко всему периоду:{' '}
            <time dateTime={current.data.start}>{formatDate(current.data.start)}</time>
            {' – '}<time dateTime={current.data.end}>{formatDate(current.data.end)}</time>.
          </p>}
          <p className="muted hint">Несколько записей за одну дату считаются одним днём с чтением.</p>
          <div className="habit-summary-counts">
            <span>Пропуски: {current.data.not_done}</span>
            <span>Дни без записи: {current.data.no_record}</span>
            {readBookCount !== null && <span>Книг с чтением: {pages(readBookCount)}</span>}
          </div>
          {Array.isArray(current.data.book_totals) && <>
            <button type="button" aria-expanded={showBooks} aria-controls="reading-period-books"
              onClick={() => setShowBooks(value => !value)}>Итоги по книгам</button>
            <div id="reading-period-books" hidden={!showBooks}>
              {showBooks && <PeriodBookTotals totals={current.data.book_totals}
                filterBookId={readingBookFilter?.day === day ? readingBookFilter.bookId : ''}
                setFilterBookId={bookId => onReadingBookFilter(bookId ? { day, bookId } : null)} />}
            </div>
          </>}
          <details open={daysOpenedFor === day} onToggle={event => {
            setDaysOpenedFor(event.currentTarget.open ? day : null)
          }}>
            <summary>Чтение по дням</summary>
            <div className="habit-mark-actions">
              <button type="button" aria-pressed={onlyReadingDays} aria-controls={daysId}
                onClick={() => setOnlyReadingDays(value => !value)}>Только дни с чтением</button>
              <button type="button" aria-pressed={recentDaysFirst} aria-controls={daysId}
                onClick={() => setRecentDaysFirst(value => !value)}>Сначала последние дни</button>
            </div>
            <div id={daysId}>
              <div aria-live="polite">
                {onlyReadingDays && visibleDays.length === 0 && <p className="muted">В этом периоде нет дней с чтением.</p>}
              </div>
              {visibleDays.length > 0 && <ul className="habit-summary-days" aria-label="Дни чтения">
                {visibleDays.map(entry => <li key={entry.day} data-state={entry.status}>
                  <button type="button" disabled={dayLocked} aria-label={`Открыть день чтения ${formatDate(entry.day)}`}
                    onClick={() => {
                      if (openDay(entry.day)) {
                        setDaysOpenedFor(null)
                        setOpen(false)
                      }
                    }}>
                    <time dateTime={entry.day}>{formatDate(entry.day).slice(0, 5)}</time>
                  </button>
                  <span>{entry.status === 'done' ? `${pages(entry.pages)} стр.` : entry.status === 'not_done' ? 'Пропуск' : 'Нет записи'}</span>
                </li>)}
              </ul>}
            </div>
          </details>
        </>}
      </>}
    </div>
  </section>
}
