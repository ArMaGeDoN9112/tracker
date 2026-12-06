import { useEffect, useRef, useState, type FormEvent } from 'react'
import { privateFetch } from './access'
import { ReadingLog } from './ReadingLog'

const statuses = {
  want_to_read: 'Хочу прочитать',
  reading: 'Читаю',
  finished: 'Прочитана',
  paused: 'Отложена',
} as const

type BookStatus = keyof typeof statuses
type BookDraft = { title: string; author: string; status: BookStatus; pages: string }
type BookFields = Omit<BookDraft, 'pages'> & { total_pages: number | null }
type Book = BookFields & { id: string; created_at: string; revision: number }
type BookRequest = BookFields & { operation_id: string }
type StatusDraft = { bookId: string; status: BookStatus; expected_revision: number }
type StatusWrite = StatusDraft & { operation_id: string }
type Catalog = { state: 'loading' | 'error' } | { state: 'ready'; books: Book[] }

const empty: BookDraft = { title: '', author: '', status: 'want_to_read', pages: '' }

export function Books({ active, csrfToken }: { active: boolean; csrfToken: () => Promise<string> }) {
  const [catalog, setCatalog] = useState<Catalog>({ state: 'loading' })
  const [version, setVersion] = useState(0)
  const [draft, setDraft] = useState<BookDraft>(empty)
  const [pending, setPending] = useState<BookRequest | null>(null)
  const [saving, setSaving] = useState(false)
  const [statusDraft, setStatusDraft] = useState<StatusDraft | null>(null)
  const [statusPending, setStatusPending] = useState<StatusWrite | null>(null)
  const [savingStatus, setSavingStatus] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')
  const [statusError, setStatusError] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const busy = useRef(false)

  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    setCatalog({ state: 'loading' })
    async function read() {
      try {
        const response = await privateFetch('/api/books', { signal: controller.signal })
        if (!response.ok) throw new Error()
        const books: Book[] = await response.json()
        if (!controller.signal.aborted) setCatalog({ state: 'ready', books })
      } catch {
        if (!controller.signal.aborted) setCatalog({ state: 'error' })
      }
    }
    void read()
    return () => controller.abort()
  }, [active, version])

  const refresh = () => setVersion(current => current + 1)

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current || statusPending) return
    setMessage('')
    setError('')
    const title = draft.title.trim()
    const author = draft.author.trim()
    const pages = draft.pages.trim()
    const total_pages = pages === '' ? null : Number(pages)
    if (!pending) {
      if (!title || !author) {
        setError(!title ? 'Введите название книги.' : 'Укажите автора.')
        return
      }
      if (total_pages !== null && (!/^\d+$/.test(pages) || total_pages < 1 || total_pages > 2147483647)) {
        setError('Введите целое число страниц от 1 до 2 147 483 647 или оставьте поле пустым.')
        return
      }
    }
    const input = pending ?? { title, author, total_pages, status: draft.status, operation_id: crypto.randomUUID() }
    busy.current = true
    setSaving(true)
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const response = await privateFetch('/api/books', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(input),
      })
      if (response.ok) {
        setPending(null)
        setDraft(empty)
        setMessage('Книга добавлена.')
        refresh()
        return
      }
      if ([400, 403, 409, 413, 422].includes(response.status)) {
        const details: { message?: string } | null = await response.json().catch(() => null)
        if (response.status === 409) setPending(null)
        setError(details?.message ?? 'Не удалось сохранить книгу. Проверьте данные.')
        return
      }
      if (response.status !== 401) throw new Error()
    } catch {
      if (sent) setPending(input)
      setError(sent ? 'Не удалось подтвердить сохранение. Повторите тот же запрос, чтобы не создать дубликат.'
        : 'Не удалось подключиться. Попробуйте ещё раз.')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  function openStatus(book: Book) {
    if (busy.current || statusPending || pending) return
    setStatusDraft({ bookId: book.id, status: book.status, expected_revision: book.revision })
    setStatusMessage('')
    setStatusError('')
  }

  async function saveStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current || pending || !statusDraft) return
    const input = statusPending ?? { ...statusDraft, operation_id: crypto.randomUUID() }
    const { bookId, ...body } = input
    busy.current = true
    setSavingStatus(true)
    setStatusMessage('')
    setStatusError('')
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const response = await privateFetch(`/api/books/${encodeURIComponent(bookId)}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(body),
      })
      if (response.ok || response.status === 409 || response.status === 404 || response.status === 422) {
        setStatusPending(null)
        setStatusDraft(null)
        if (response.ok) setStatusMessage('Статус книги сохранён.')
        else {
          const details: { message?: string } | null = await response.json().catch(() => null)
          setStatusError(details?.message ?? 'Не удалось сохранить статус книги.')
        }
        refresh()
        return
      }
      throw new Error()
    } catch {
      if (sent) setStatusPending(input)
      setStatusError(sent || statusPending ? 'Не удалось подтвердить смену статуса книги. Повторите сохранение.'
        : 'Не удалось подключиться. Попробуйте ещё раз.')
    } finally {
      busy.current = false
      setSavingStatus(false)
    }
  }

  return <>
    <ReadingLog active={active} books={catalog.state === 'ready' ? catalog.books : null} csrfToken={csrfToken} />
    {active && <div className="book-layout">
      <section aria-labelledby="book-create-heading">
        <h2 id="book-create-heading">Новая книга</h2>
        <form aria-busy={saving} onSubmit={create}>
          <fieldset disabled={saving || pending !== null || savingStatus || statusPending !== null}>
            <label htmlFor="book-title">Название</label>
            <input id="book-title" required maxLength={200} value={draft.title}
              onChange={event => setDraft({ ...draft, title: event.target.value })} />
            <label htmlFor="book-author">Автор</label>
            <input id="book-author" required maxLength={200} value={draft.author}
              onChange={event => setDraft({ ...draft, author: event.target.value })} />
            <label htmlFor="book-status">Статус</label>
            <select id="book-status" value={draft.status}
              onChange={event => setDraft({ ...draft, status: event.currentTarget.value as BookStatus })}>
              {(Object.keys(statuses) as BookStatus[]).map(status => <option key={status} value={status}>{statuses[status]}</option>)}
            </select>
            <label htmlFor="book-pages">Страниц в книге (необязательно)</label>
            <input id="book-pages" inputMode="numeric" maxLength={10} value={draft.pages}
              onChange={event => setDraft({ ...draft, pages: event.target.value })} />
          </fieldset>
          <button type="submit" className="primary-action" disabled={saving || savingStatus || statusPending !== null}>
            {saving ? 'Сохраняем…' : pending ? 'Повторить сохранение книги' : 'Добавить книгу'}
          </button>
          {message && <p role="status">{message}</p>}
          {error && <p className="error" role="alert">{error}</p>}
        </form>
      </section>
      <section aria-labelledby="book-catalog-heading">
        <h2 id="book-catalog-heading">Мои книги</h2>
        {statusMessage && <p role="status">{statusMessage}</p>}
        {statusError && <p className="error" role="alert">{statusError}</p>}
        {catalog.state === 'loading' && <p role="status">Загружаем книги…</p>}
        {catalog.state === 'error' && <>
          <p role="alert" className="error">Не удалось загрузить список книг.</p>
          <button type="button" onClick={refresh}>Повторить загрузку книг</button>
        </>}
        {catalog.state === 'ready' && (catalog.books.length === 0
          ? <p className="muted">Список пока пуст. Добавьте первую книгу.</p>
          : <ul className="book-list" aria-label="Список книг">
            {catalog.books.map(book => <li key={book.id}>
              <strong>{book.title}</strong>
              <span>{book.author}</span>
              <span className="muted">{statuses[book.status]}{book.total_pages !== null ? ` · ${book.total_pages.toLocaleString('ru-RU')} стр.` : ''}</span>
              {statusDraft?.bookId === book.id
                ? <form className="book-status-form" onSubmit={saveStatus} aria-busy={savingStatus}>
                  <label htmlFor="edit-book-status">Новый статус</label>
                  <select id="edit-book-status" disabled={savingStatus || statusPending !== null} value={statusDraft.status}
                    onChange={event => setStatusDraft({ ...statusDraft, status: event.currentTarget.value as BookStatus })}>
                    {(Object.keys(statuses) as BookStatus[]).map(status => <option key={status} value={status}>{statuses[status]}</option>)}
                  </select>
                  <div className="habit-mark-actions">
                    <button type="submit" disabled={saving || savingStatus || pending !== null || (!statusPending && statusDraft.status === book.status)}>
                      {statusPending ? 'Повторить смену статуса' : 'Сохранить статус'}
                    </button>
                    <button type="button" disabled={savingStatus || statusPending !== null}
                      onClick={() => { setStatusDraft(null); setStatusError('') }}>Отмена</button>
                  </div>
                </form>
                : <button type="button" className="book-status-edit" aria-label={`Изменить статус: ${book.title}`}
                  disabled={saving || savingStatus || pending !== null || statusPending !== null}
                  onClick={() => openStatus(book)}>Изменить статус</button>}
            </li>)}
          </ul>)}
      </section>
    </div>}
  </>
}
