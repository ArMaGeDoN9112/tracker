import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { privateFetch } from './access'
import { BookRecentReading } from './BookRecentReading'
import { BookDetailsFields, type BookDetailsDraft } from './BookDetailsFields'
import { ReadingLog, type ReadingLogHandle } from './ReadingLog'
import type { TrackingDate } from './trackingDate'
import { useBookReadingStats } from './useBookReadingStats'
import { bookSearchKey, bookStatuses as statuses, type BookDetails, type BookStatus } from './bookDetails'

type BookStatusFilter = BookStatus | 'all' | 'unfinished'
type BookSort = 'catalog' | 'recent' | 'days' | 'title'
type BookDraft = BookDetailsDraft & { status: BookStatus }
type Book = BookDetails & { id: string; created_at: string; revision: number }
type BookRequest = BookDetails & { operation_id: string }
type BookMetadata = Omit<BookDetails, 'status'>
type EditTarget = { bookId: string; expected_revision: number }
type EditDraft = EditTarget & ({ kind: 'status'; status: BookStatus } | ({ kind: 'metadata'; fromVolume: boolean } & BookDetailsDraft))
type EditWrite = EditTarget & { operation_id: string } & ({ kind: 'status'; status: BookStatus } | ({ kind: 'metadata' } & BookMetadata))
type Catalog = { state: 'loading' | 'error' } | { state: 'ready'; books: Book[] }

const titleCollator = new Intl.Collator('ru', { sensitivity: 'accent' })

function volumeProgress(pages: number, volume: number) {
  const ratio = `${pages.toLocaleString('ru-RU')} из ${volume.toLocaleString('ru-RU')} стр.`
  if (pages > volume) return `${ratio} · Больше объёма книги`
  const percent = Math.floor(pages * 100 / volume)
  const percentLabel = pages > 0 && percent === 0 ? 'меньше 1%' : `${percent}%`
  return `${ratio} (${percentLabel})`
}

const volumeShortcutId = (bookId: string) => `book-volume-shortcut-${bookId}`

const empty: BookDraft = { title: '', author: '', status: 'want_to_read', pages: '' }

function AuthorWithMatch({ author, query }: { author: string; query: string }) {
  // A raw slice is safe only when case folding preserves offsets and there
  // are no combining marks or multi-unit characters to split.
  if (!query || author.normalize('NFC') !== author || /\p{M}/u.test(author)
      || Array.from(author).some(char => char.length !== 1 || char.toLowerCase().length !== 1)) return <span>{author}</span>
  const start = author.toLowerCase().indexOf(query)
  const end = start + query.length
  if (start < 0 || bookSearchKey(author.slice(start, end)) !== query) return <span>{author}</span>
  return <span>{author.slice(0, start)}<mark>{author.slice(start, end)}</mark>{author.slice(end)}</span>
}

function bookMetadata(draft: BookDetailsDraft): BookMetadata | string {
  const title = draft.title.trim()
  const author = draft.author.trim()
  const pages = draft.pages.trim()
  const total_pages = pages === '' ? null : Number(pages)
  if (!title || !author) return !title ? 'Введите название книги.' : 'Укажите автора.'
  if (total_pages !== null && (!/^\d+$/.test(pages) || total_pages < 1 || total_pages > 2147483647)) {
    return 'Введите целое число страниц от 1 до 2 147 483 647 или оставьте поле пустым.'
  }
  return { title, author, total_pages }
}

export function Books({ active, csrfToken, trackingDate }: {
  active: boolean; csrfToken: () => Promise<string>
  trackingDate: TrackingDate
}) {
  const [catalog, setCatalog] = useState<Catalog>({ state: 'loading' })
  const [version, setVersion] = useState(0)
  const [readingRevision, setReadingRevision] = useState(0)
  const [sort, setSort] = useState<BookSort>('catalog')
  const [statusFilter, setStatusFilter] = useState<BookStatusFilter>('all')
  const [search, setSearch] = useState('')
  const createTitle = useRef<HTMLInputElement>(null)
  const editPages = useRef<HTMLInputElement>(null)
  const restoreVolumeShortcut = useRef<string | null>(null)
  const catalogHeading = useRef<HTMLHeadingElement>(null)
  const searchField = useRef<HTMLInputElement>(null)
  const statusField = useRef<HTMLSelectElement>(null)
  const readingLog = useRef<ReadingLogHandle>(null)
  const [readingChoiceError, setReadingChoiceError] = useState<{ bookId: string; text: string } | null>(null)
  const [draft, setDraft] = useState<BookDraft>(empty)
  const [pending, setPending] = useState<BookRequest | null>(null)
  const [saving, setSaving] = useState(false)
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null)
  const volumeEditBookId = editDraft?.kind === 'metadata' && editDraft.fromVolume ? editDraft.bookId : null
  const [editPending, setEditPending] = useState<EditWrite | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [editMessage, setEditMessage] = useState('')
  const [editError, setEditError] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const busy = useRef(false)
  const createFieldsLocked = saving || pending !== null || savingEdit || editPending !== null
  const books = catalog.state === 'ready' ? catalog.books : null
  const query = bookSearchKey(search)
  const matchesSearch = (book: Book) => !query || bookSearchKey(book.title).includes(query) || bookSearchKey(book.author).includes(query)
  const matchesStatus = (book: Book) => statusFilter === 'all'
    || (statusFilter === 'unfinished' ? book.status !== 'finished' : book.status === statusFilter)
  const matchingBooks = books?.filter(book => book.id === editDraft?.bookId || (matchesSearch(book) && matchesStatus(book)))
  let emptyFilterMessage = 'Книги не найдены.'
  if (books?.length && matchingBooks?.length === 0) {
    const searchHasMatches = books.some(matchesSearch)
    const statusHasMatches = books.some(matchesStatus)
    if (!searchHasMatches && !statusHasMatches) emptyFilterMessage = 'По запросу ничего не найдено, и книг с выбранным статусом нет.'
    else if (!searchHasMatches) emptyFilterMessage = 'По этому запросу книг не найдено.'
    else if (!statusHasMatches) emptyFilterMessage = statusFilter === 'unfinished'
      ? 'Все книги отмечены прочитанными.' : 'Нет книг с таким статусом.'
    else emptyFilterMessage = 'По запросу есть книги, но не с выбранным статусом.'
  }
  const stats = useBookReadingStats(active && Boolean(books?.length))
  const byBook = stats.load.state === 'ready' ? stats.load.byBook : null
  const readingDayCount = (book: Book) => {
    const statsRow = byBook?.get(book.id)
    return byBook ? (statsRow ? statsRow.reading_days : 0) : undefined
  }
  const compareReadingDate = (first: Book, second: Book) => {
    // ISO dates sort lexically. An empty date comes last; stable ties retain catalogue order.
    const a = byBook?.get(first.id)?.last_read_day ?? ''
    const b = byBook?.get(second.id)?.last_read_day ?? ''
    return a === b ? 0 : a > b ? -1 : 1
  }
  let visibleBooks = matchingBooks
  if (sort === 'title') {
    // The filtered array is separate from the catalogue used by the journal; stable ties retain catalogue order.
    visibleBooks = matchingBooks?.sort((first, second) => titleCollator.compare(first.title, second.title))
  } else if (sort === 'recent' && byBook) {
    visibleBooks = matchingBooks?.sort(compareReadingDate)
  } else if (sort === 'days' && byBook) {
    // Older servers omit reading_days: unknown counts sort after known zero.
    visibleBooks = matchingBooks?.sort((first, second) =>
      (readingDayCount(second) ?? -1) - (readingDayCount(first) ?? -1))
  }
  const filteredCatalogIds = matchingBooks && (query || statusFilter !== 'all')
    ? new Set(matchingBooks.map(book => book.id)) : null
  const journalBooks = books && byBook ? [...books].sort(compareReadingDate) : books
  const [mostRecent, secondMostRecent] = journalBooks ?? []
  const lastReadDay = mostRecent ? byBook?.get(mostRecent.id)?.last_read_day : undefined
  // The stats are only per day: don't guess which book came last on a shared day.
  const secondReadDay = secondMostRecent ? byBook?.get(secondMostRecent.id)?.last_read_day : undefined
  const suggestedBook = lastReadDay && lastReadDay !== secondReadDay ? mostRecent : undefined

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

  useLayoutEffect(() => {
    if (volumeEditBookId !== null) {
      editPages.current?.focus()
    } else if (restoreVolumeShortcut.current !== null) {
      const shortcut = document.getElementById(volumeShortcutId(restoreVolumeShortcut.current))
      restoreVolumeShortcut.current = null
      const returnTarget = shortcut ?? catalogHeading.current
      returnTarget?.focus()
    }
  }, [volumeEditBookId])

  const refresh = () => setVersion(current => current + 1)

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current || editPending) return
    setMessage('')
    setError('')
    const metadata = bookMetadata(draft)
    if (!pending && typeof metadata === 'string') {
      setError(metadata)
      return
    }
    const input = pending ?? (typeof metadata === 'string' ? null
      : { ...metadata, status: draft.status, operation_id: crypto.randomUUID() })
    if (!input) return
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

  function openEdit(book: Book, kind: EditDraft['kind'], fromVolume = false) {
    if (busy.current || editPending || pending || (fromVolume && editDraft)) return
    const target = { bookId: book.id, expected_revision: book.revision }
    setEditDraft(kind === 'status' ? { ...target, kind, status: book.status }
      : { ...target, kind, fromVolume, title: book.title, author: book.author, pages: String(book.total_pages ?? '') })
    setEditMessage('')
    setEditError('')
  }

  function cancelEdit() {
    restoreVolumeShortcut.current = volumeEditBookId
    setEditDraft(null)
    setEditError('')
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current || pending || !editDraft) return
    let input = editPending
    if (!input) {
      const { bookId, expected_revision, kind } = editDraft
      const target = { bookId, expected_revision, operation_id: crypto.randomUUID() }
      if (kind === 'status') input = { ...target, kind, status: editDraft.status }
      else {
        const metadata = bookMetadata(editDraft)
        if (typeof metadata === 'string') {
          setEditError(metadata)
          return
        }
        input = { ...target, kind, ...metadata }
      }
    }
    const { bookId, kind, ...body } = input
    busy.current = true
    setSavingEdit(true)
    setEditMessage('')
    setEditError('')
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const response = await privateFetch(`/api/books/${encodeURIComponent(bookId)}/${kind}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(body),
      })
      if (response.ok || [400, 403, 404, 409, 413, 422].includes(response.status)) {
        setEditPending(null)
        const refreshCatalog = response.ok || response.status === 409 || response.status === 404
        if (refreshCatalog) {
          setEditDraft(null)
          refresh()
        }
        if (response.ok) setEditMessage(kind === 'status' ? 'Статус книги сохранён.' : 'Карточка книги сохранена.')
        else {
          const details: { message?: string } | null = await response.json().catch(() => null)
          setEditError(details?.message ?? (kind === 'status' ? 'Не удалось сохранить статус книги.' : 'Не удалось сохранить карточку книги.'))
        }
        return
      }
      if (response.status !== 401) throw new Error()
      setEditPending(null)
      setEditDraft(null)
    } catch {
      if (sent) setEditPending(input)
      setEditError(sent || editPending
        ? (kind === 'status' ? 'Не удалось подтвердить смену статуса книги. Повторите сохранение.'
          : 'Не удалось подтвердить правку книги. Повторите то же сохранение.')
        : 'Не удалось подключиться. Попробуйте ещё раз.')
    } finally {
      busy.current = false
      setSavingEdit(false)
    }
  }

  function chooseForReading(bookId: string) {
    const result = readingLog.current?.chooseBook(bookId)
    setReadingChoiceError(result === 'selected' ? null : {
      bookId,
      text: result === 'locked' ? 'Сначала завершите текущую запись в журнале чтения.'
        : 'Журнал ещё не готов. Проверьте раздел «Записать чтение».',
    })
  }

  function openBookEntries(bookId: string) {
    const result = readingLog.current?.openBookEntries(bookId)
    setReadingChoiceError(result === 'opened' ? null : {
      bookId,
      text: result === 'locked' ? 'Сначала завершите текущее действие в журнале чтения.'
        : 'Не удалось открыть записи за выбранный день. Проверьте раздел «Записать чтение».',
    })
  }

  function openLastReadDay(bookId: string, lastDay: string) {
    const result = readingLog.current?.openReadingDay(lastDay)
    setReadingChoiceError(result === 'opened' ? null : {
      bookId,
      text: result === 'locked' ? 'Сначала завершите текущее действие в журнале чтения.'
        : 'Не удалось открыть этот день. Проверьте раздел «Записать чтение».',
    })
  }

  function focusNewBookTitle() {
    if (!busy.current && !createFieldsLocked) createTitle.current?.focus()
  }

  return <>
    <ReadingLog ref={readingLog} active={active} books={journalBooks} filteredCatalogIds={filteredCatalogIds}
      catalogStatusFiltered={Boolean(books?.length) && statusFilter !== 'all'}
      suggestedBook={suggestedBook} bookStats={byBook} csrfToken={csrfToken} trackingDate={trackingDate}
      onOpenCatalog={() => catalogHeading.current?.focus()}
      onStartFirstBook={active && !createFieldsLocked ? focusNewBookTitle : undefined} onEntriesChanged={() => {
      setReadingChoiceError(null)
      stats.refresh()
      setReadingRevision(value => value + 1)
    }} />
    {active && <div className="book-layout">
      <section aria-labelledby="book-create-heading">
        <h2 id="book-create-heading">Новая книга</h2>
        <form aria-busy={saving} onSubmit={create}>
          <fieldset disabled={createFieldsLocked}>
            <BookDetailsFields mode="create" titleRef={createTitle} draft={draft} onChange={(field, value) => setDraft({ ...draft, [field]: value })} />
            <label htmlFor="book-status">Статус</label>
            <select id="book-status" value={draft.status}
              onChange={event => setDraft({ ...draft, status: event.currentTarget.value as BookStatus })}>
              {(Object.keys(statuses) as BookStatus[]).map(status => <option key={status} value={status}>{statuses[status]}</option>)}
            </select>
          </fieldset>
          <button type="submit" className="primary-action" disabled={saving || savingEdit || editPending !== null}>
            {saving ? 'Сохраняем…' : pending ? 'Повторить сохранение книги' : 'Добавить книгу'}
          </button>
          {message && <p role="status">{message}</p>}
          {error && <p className="error" role="alert">{error}</p>}
        </form>
      </section>
      <section aria-labelledby="book-catalog-heading">
        <h2 id="book-catalog-heading" ref={catalogHeading} tabIndex={-1}>Мои книги</h2>
        {editMessage && <p role="status">{editMessage}</p>}
        {editError && <p className="error" role="alert">{editError}</p>}
        {catalog.state === 'loading' && <p role="status">Загружаем книги…</p>}
        {catalog.state === 'error' && <>
          <p role="alert" className="error">Не удалось загрузить список книг.</p>
          <button type="button" onClick={refresh}>Повторить загрузку книг</button>
        </>}
        {books && books.length > 0 && stats.load.state === 'loading' && <p role="status">Загружаем статистику книг…</p>}
        {books && books.length > 0 && stats.load.state === 'error' && <>
          <p role="alert" className="error">Не удалось загрузить статистику книг.</p>
          <button type="button" onClick={stats.refresh}>Повторить загрузку статистики</button>
        </>}
        {books && books.length > 0 && <div>
          <label htmlFor="book-search">Поиск по названию или автору</label>
          <input id="book-search" ref={searchField} type="search" autoComplete="off" value={search}
            disabled={editDraft !== null} onChange={event => setSearch(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key !== 'Escape' || event.nativeEvent.isComposing || !search) return
              event.preventDefault()
              setSearch('')
            }} />
          {search && <button type="button" disabled={editDraft !== null} onClick={() => {
            setSearch('')
            searchField.current?.focus()
          }}>Очистить поиск</button>}
          <label htmlFor="book-status-filter">Фильтр по статусу</label>
          <select id="book-status-filter" ref={statusField} value={statusFilter} disabled={editDraft !== null}
            onChange={event => setStatusFilter(event.currentTarget.value as BookStatusFilter)}>
            <option value="all">Все книги</option>
            {(Object.keys(statuses) as BookStatus[]).map(status => <option key={status} value={status}>{statuses[status]}</option>)}
            <option value="unfinished">Не прочитаны</option>
          </select>
          {statusFilter !== 'all' && <button type="button" disabled={editDraft !== null} onClick={() => {
            setStatusFilter('all')
            statusField.current?.focus()
          }}>Сбросить фильтр по статусу</button>}
          {query && statusFilter !== 'all' && <button type="button" disabled={editDraft !== null} onClick={() => {
            setSearch('')
            setStatusFilter('all')
            searchField.current?.focus()
          }}>Сбросить фильтры</button>}
          <label htmlFor="book-sort">Порядок книг</label>
          <select id="book-sort" value={sort} disabled={editDraft !== null}
            onChange={event => {
              const value = event.currentTarget.value
              setSort(value === 'recent' || value === 'days' || value === 'title' ? value : 'catalog')
            }}>
            <option value="catalog">Как в каталоге</option>
            <option value="recent">Недавно читали</option>
            <option value="days">По числу дней чтения</option>
            <option value="title">По названию</option>
          </select>
          {(sort === 'recent' || sort === 'days') && !byBook && <p className="muted">Пока показан порядок каталога без статистики чтения.</p>}
        </div>}
        <div role="status" className="muted">
          {books && books.length > 0 && visibleBooks && (Boolean(query) || statusFilter !== 'all') && <>
            {statusFilter !== 'all' && <p>Статус фильтра: {statusFilter === 'unfinished' ? 'Не прочитаны' : statuses[statusFilter]}</p>}
            <p>Показано книг: {visibleBooks.length.toLocaleString('ru-RU')} из {books.length.toLocaleString('ru-RU')}.</p>
            {visibleBooks.length === 0 && <p>{emptyFilterMessage}</p>}
          </>}
        </div>
        {books && visibleBooks && (books.length === 0
          ? <>
            <p className="muted">Список пока пуст. Добавьте первую книгу.</p>
            {!createFieldsLocked && <div className="habit-mark-actions">
              <button type="button" className="secondary" onClick={focusNewBookTitle}>К форме добавления книги</button>
            </div>}
          </>
          : visibleBooks.length > 0 && <ul className="book-list" aria-label="Список книг">
            {visibleBooks.map(book => {
              const reading = byBook?.get(book.id)
              const readingDays = readingDayCount(book)
              const readingEntries = byBook && (reading ? reading.reading_entries : 0)
              const firstDay = reading?.first_read_day
              const lastDay = reading?.last_read_day
              const lastDate = lastDay?.split('-').reverse().join('.')
              return <li key={book.id}>
              <strong>{book.title}</strong>
              <AuthorWithMatch author={book.author} query={query} />
              <span className="muted">{statuses[book.status]}{book.total_pages !== null ? ` · ${book.total_pages.toLocaleString('ru-RU')} стр.` : ''}</span>
              {byBook && (reading ? <span className="muted">
                Записано: {reading.pages.toLocaleString('ru-RU')} стр. · Последнее чтение: {' '}
                <time dateTime={lastDay}>{lastDate}</time>
              </span> : <>
                <span className="muted">Нет записей чтения</span>
                {book.status === 'finished' && <span className="muted">Можно отметить книгу прочитанной без записей в журнале.</span>}
              </>)}
              {firstDay && <span className="muted">
                Первое чтение: {' '}
                <time dateTime={firstDay}>{firstDay.split('-').reverse().join('.')}</time>
              </span>}
              {typeof readingDays === 'number' && <span className="muted">
                Дней с чтением: {readingDays.toLocaleString('ru-RU')}
              </span>}
              {typeof readingEntries === 'number' && <span className="muted">
                Записей чтения: {readingEntries.toLocaleString('ru-RU')}
              </span>}
              {byBook && (book.total_pages !== null ? <span className="muted">
                По объёму книги: {volumeProgress(reading?.pages ?? 0, book.total_pages)}
              </span> : reading && <>
                <span className="muted">Прогресс не рассчитан: объём книги не указан.</span>
                {editDraft?.bookId !== book.id && <button type="button" className="book-status-edit"
                  id={volumeShortcutId(book.id)} aria-label={`Указать объём книги: ${book.title} · ${book.author}`}
                  disabled={createFieldsLocked || editDraft !== null}
                  onClick={() => openEdit(book, 'metadata', true)}>Указать объём книги</button>}
              </>)}
              {editDraft?.bookId === book.id
                ? <form className="book-status-form" onSubmit={saveEdit} aria-busy={savingEdit}>
                  <fieldset disabled={savingEdit || editPending !== null}>
                    {editDraft.kind === 'status' ? <>
                      <label htmlFor="edit-book-status">Новый статус</label>
                      <select id="edit-book-status" value={editDraft.status}
                        onChange={event => setEditDraft({ ...editDraft, status: event.currentTarget.value as BookStatus })}>
                        {(Object.keys(statuses) as BookStatus[]).map(status => <option key={status} value={status}>{statuses[status]}</option>)}
                      </select>
                    </> : <BookDetailsFields mode="edit" draft={editDraft} pagesRef={editPages}
                      onChange={(field, value) => setEditDraft({ ...editDraft, [field]: value })} />}
                  </fieldset>
                  <div className="habit-mark-actions">
                    <button type="submit" disabled={saving || savingEdit || pending !== null
                      || (!editPending && editDraft.kind === 'status' && editDraft.status === book.status)}>
                      {editDraft.kind === 'status' ? (editPending ? 'Повторить смену статуса' : 'Сохранить статус')
                        : (editPending ? 'Повторить правку книги' : 'Сохранить карточку')}
                    </button>
                    <button type="button" disabled={savingEdit || editPending !== null}
                      onClick={cancelEdit}>Отмена</button>
                  </div>
                </form>
                : <div className="habit-mark-actions">
                  <button type="button" className="book-status-edit" aria-label={`К записи чтения: ${book.title} · ${book.author}`}
                    onClick={() => chooseForReading(book.id)}>К записи чтения</button>
                  <button type="button" className="book-status-edit" aria-label={`Записи за выбранный день: ${book.title} · ${book.author}`}
                    onClick={() => openBookEntries(book.id)}>Записи за выбранный день</button>
                  {lastDay && <button type="button" className="book-status-edit"
                    aria-label={`Открыть день чтения ${lastDate}: ${book.title} · ${book.author}`}
                    onClick={() => openLastReadDay(book.id, lastDay)}>Открыть день чтения {lastDate}</button>}
                  <button type="button" className="book-status-edit" aria-label={`Изменить статус: ${book.title}`}
                    disabled={saving || savingEdit || pending !== null || editPending !== null}
                    onClick={() => openEdit(book, 'status')}>Изменить статус</button>
                  <button type="button" className="book-status-edit" aria-label={`Изменить карточку: ${book.title}`}
                    disabled={saving || savingEdit || pending !== null || editPending !== null}
                    onClick={() => openEdit(book, 'metadata')}>Изменить карточку</button>
                </div>}
              {editDraft?.bookId !== book.id && <BookRecentReading bookId={book.id} title={book.title}
                author={book.author} revision={readingRevision} />}
              {readingChoiceError?.bookId === book.id && <p role="status">{readingChoiceError.text}</p>}
            </li>})}
          </ul>)}
      </section>
    </div>}
  </>
}
