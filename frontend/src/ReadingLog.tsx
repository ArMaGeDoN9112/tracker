import { useEffect, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from 'react'
import { privateFetch } from './access'
import { bookSearchKey, type BookDetails } from './bookDetails'
import { localMinute } from './time'
import { TrackingDayControls } from './TrackingDayControls'
import { earliestTrackingDay, type TrackingDate } from './trackingDate'

type BookChoice = Pick<BookDetails, 'title' | 'author' | 'total_pages'> & { id: string }
type ReadingEntry = { id: string; book_id: string; pages: number; revision: number; created_at?: string }
type ReadingDay = { day: string; entries: ReadingEntry[]; totals: { book_id: string; pages: number }[]; total_pages: number }
type LoadState = { state: 'loading' | 'error' } | { state: 'ready'; data: ReadingDay }
type ReadingWrite = { operation_id: string; book_id: string; pages: number; day: string }

type ReadingEdit = { entry: ReadingEntry; pages: string }
type DeletionFocus = { entryId: string; control: 'cancel' | 'trigger' }
type ReadingMutation =
  | { kind: 'add'; body: ReadingWrite }
  | { kind: 'edit'; entryId: string; body: { operation_id: string; expected_revision: number; pages: number } }
  | { kind: 'delete'; entryId: string; day: string; body: { operation_id: string; expected_revision: number } }

const pagesValue = (text: string) => {
  const value = Number(text.trim())
  return /^\d+$/.test(text.trim()) && value >= 1 && value <= 2147483647 ? value : null
}
const pagesError = 'Введите положительное целое число страниц (не больше 2 147 483 647).'

const format = (pages: number) => pages.toLocaleString('ru-RU')

function savedMinute(value: unknown) {
  if (typeof value !== 'string') return null
  const date = new Date(value)
  // The API emits canonical UTC timestamps; never interpret a zone-less value as device time.
  return Number.isFinite(date.getTime()) && date.toISOString() === value ? localMinute(value).slice(-5) : null
}

export type ReadingDayJump = 'opened' | 'locked' | 'unavailable'

export type ReadingLogHandle = {
  openReadingDay: (day: string) => ReadingDayJump
  openBookEntries: (bookId: string) => ReadingDayJump
  chooseBook: (bookId: string) => 'selected' | 'locked' | 'unavailable'
}

export function ReadingLog({ active, books, filteredCatalogIds, catalogStatusFiltered, suggestedBook, bookStats, csrfToken, onEntriesChanged, onStartFirstBook, onOpenCatalog, trackingDate, ref }: {
  active: boolean; books: BookChoice[] | null; csrfToken: () => Promise<string>; onEntriesChanged: () => void
  trackingDate: TrackingDate; suggestedBook?: BookChoice
  filteredCatalogIds: ReadonlySet<string> | null
  catalogStatusFiltered: boolean
  bookStats: ReadonlyMap<string, { pages: number; last_read_day: string }> | null
  onStartFirstBook?: () => void
  onOpenCatalog: () => void
  ref: Ref<ReadingLogHandle>
}) {
  const [loaded, setLoaded] = useState<{ selected: string | null; day: LoadState } | null>(null)
  const [writeSelection, setWriteSelection] = useState<string | null>(null)
  const [generation, setGeneration] = useState(0)
  const [bookId, setBookId] = useState('')
  const [bookSearch, setBookSearch] = useState('')
  const [entryBookFilter, setEntryBookFilter] = useState('')
  const [pages, setPages] = useState('')
  const [pending, setPending] = useState<ReadingMutation | null>(null)
  const [deletion, setDeletion] = useState<ReadingEntry | null>(null)
  const [edit, setEdit] = useState<ReadingEdit | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState<string | { deletedDay: string }>('')
  const busy = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const bookSearchInput = useRef<HTMLInputElement>(null)
  const entryFilterSelect = useRef<HTMLSelectElement>(null)
  const entryDetails = useRef<HTMLDetailsElement>(null)
  const entryDetailsSummary = useRef<HTMLElement>(null)
  const pagesInput = useRef<HTMLInputElement>(null)
  const deletionFocus = useRef<DeletionFocus | null>(null)
  const restoreAfterDeletion = useRef<{ selection: string | null } | null>(null)
  const retryMutation = useRef<HTMLButtonElement>(null)
  const cancelledEdit = useRef<string | null>(null)
  const locked = saving || pending !== null
  // Navigation can change the shared selection while a hidden journal write is pending.
  const { selected: sharedDay, today, onSelect, onToday } = trackingDate
  const selected = locked ? writeSelection : sharedDay
  const day: LoadState = loaded && loaded.selected === selected ? loaded.day : { state: 'loading' }
  const [previousSelection, setPreviousSelection] = useState(selected)
  if (previousSelection !== selected) {
    setPreviousSelection(selected)
    if (typeof message !== 'string') setMessage('')
    setEntryBookFilter('')
    setEdit(null)
    setDeletion(null)
  }

  useImperativeHandle(ref, () => ({
    chooseBook(id) {
      if (locked || busy.current) return 'locked'
      if (!active || day.state !== 'ready' || !pagesInput.current || !books?.some(book => book.id === id)) {
        return 'unavailable'
      }
      setBookId(id)
      // Focus inside the click handler so a touch can open the mobile keyboard.
      pagesInput.current.focus()
      return 'selected'
    },
    openBookEntries(id) {
      if (locked || busy.current || edit || deletion) return 'locked'
      if (!active || day.state !== 'ready' || !heading.current || !books?.some(book => book.id === id)) {
        return 'unavailable'
      }
      const details = entryDetails.current
      const summary = entryDetailsSummary.current
      if (!details || !summary) {
        heading.current.focus()
        return 'opened'
      }
      setEntryBookFilter(id)
      details.open = true
      summary.focus()
      return 'opened'
    },
    openReadingDay(value) {
      // Do not discard an in-place edit or switch the target of an unconfirmed write.
      if (locked || busy.current || edit || deletion) return 'locked'
      if (!active || !today || !heading.current || !selectDay(value)) return 'unavailable'
      setEntryBookFilter('')
      heading.current.focus()
      return 'opened'
    },
  }))

  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    setLoaded(null)
    async function read() {
      try {
        const query = selected ? `?day=${encodeURIComponent(selected)}` : ''
        const response = await privateFetch(`/api/reading${query}`, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data: ReadingDay = await response.json()
        if (!controller.signal.aborted) {
          if (!selected) onToday(data.day)
          setLoaded({ selected, day: { state: 'ready', data } })
        }
      } catch {
        if (!controller.signal.aborted) setLoaded({ selected, day: { state: 'error' } })
      }
    }
    void read()
    return () => controller.abort()
  }, [active, selected, generation, onToday])

  useEffect(() => {
    const target = restoreAfterDeletion.current
    if (!target) return
    if (!active || target.selection !== selected) {
      restoreAfterDeletion.current = null
      return
    }
    if (!loaded || loaded.selected !== selected || loaded.day.state === 'loading') return
    restoreAfterDeletion.current = null
    if (document.activeElement !== document.body) return
    if (entryDetails.current && entryDetailsSummary.current) {
      entryDetails.current.open = true
      entryDetailsSummary.current.focus()
    } else {
      heading.current?.focus()
    }
  }, [active, generation, loaded, selected])

  function refresh() {
    setLoaded(null)
    setGeneration(current => current + 1)
  }

  function selectDay(value: string | null) {
    if (locked || busy.current || (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < earliestTrackingDay || value > today))) return false
    setEdit(null)
    setDeletion(null)
    onSelect(value === today ? null : value)
    setMessage('')
    setError('')
    refresh()
    return true
  }

  const chosen = books?.some(book => book.id === bookId) ? bookId : books?.length === 1 ? books[0].id : ''

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current || (pending && pending.kind !== 'add')) return
    if (pending) {
      void send(pending)
      return
    }
    if (day.state !== 'ready' || !chosen) return
    const value = pagesValue(pages)
    if (value === null) {
      setError(pagesError)
      return
    }
    void send({ kind: 'add', body: { operation_id: crypto.randomUUID(), book_id: chosen, day: day.data.day, pages: value } })
  }

  function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!edit || busy.current || pending) return
    const value = pagesValue(edit.pages)
    if (value === null) {
      setError(pagesError)
      return
    }
    void send({ kind: 'edit', entryId: edit.entry.id,
      body: { operation_id: crypto.randomUUID(), expected_revision: edit.entry.revision, pages: value } })
  }

  async function send(input: ReadingMutation) {
    if (busy.current) return
    setError('')
    setMessage('')
    busy.current = true
    if (!pending) setWriteSelection(selected)
    setSaving(true)
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const path = input.kind === 'add' ? '/api/reading'
        : `/api/reading/${input.entryId}${input.kind === 'delete' ? '/delete' : ''}`
      const response = await privateFetch(path, {
        method: input.kind === 'edit' ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(input.body),
      })
      if (response.ok) {
        setPending(null)
        if (input.kind === 'edit') {
          setEdit(null)
          setMessage('Запись исправлена.')
        } else if (input.kind === 'delete') {
          const focused = document.activeElement
          if (heading.current && (focused === document.body || focused === retryMutation.current
            || entryDetails.current?.contains(focused))) {
            restoreAfterDeletion.current = { selection: selected }
          }
          setDeletion(null)
          setMessage({ deletedDay: input.day })
        } else {
          setBookId(input.body.book_id)
          setPages('')
          setMessage('Страницы записаны.')
        }
        refresh()
        onEntriesChanged()
        return
      }
      if ([400, 403, 404, 409, 413, 422].includes(response.status)) {
        const details: { message?: string } | null = await response.json().catch(() => null)
        if ([404, 409, 422].includes(response.status)) setPending(null)
        if (input.kind !== 'add' && [404, 409].includes(response.status)) {
          setEdit(null)
          setDeletion(null)
          refresh()
          onEntriesChanged()
        }
        setError(details?.message ?? 'Не удалось сохранить страницы.')
        return
      }
      if (response.status !== 401) throw new Error()
    } catch {
      if (sent) setPending(input)
      setError(sent ? 'Не удалось подтвердить запись страниц. Повторите тот же запрос, чтобы не создать дубликат.'
        : 'Не удалось подключиться. Попробуйте ещё раз.')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  function focusCancelledEdit(button: HTMLButtonElement | null, entryId: string) {
    if (button && cancelledEdit.current === entryId) {
      cancelledEdit.current = null
      button.focus()
    }
  }

  function focusDeletionControl(button: HTMLButtonElement | null, entryId: string, control: DeletionFocus['control']) {
    const target = deletionFocus.current
    if (button && target?.entryId === entryId && target.control === control) {
      deletionFocus.current = null
      button.focus()
    }
  }

  if (!active) return null
  const titles = new Map(books?.map(book => [book.id, `${book.title} · ${book.author}`]))
  const label = (id: string) => titles.get(id) ?? 'Книга из каталога'
  const entries = day.state === 'ready' ? day.data.entries : []
  const visibleEntries = entries.filter(entry => !entryBookFilter || entry.book_id === entryBookFilter).reverse()
  const entryBooks = [...new Set(entries.map(entry => entry.book_id))]
  const hasMultipleEntryBooks = entryBooks.length > 1
  if (entryBookFilter && !entryBooks.includes(entryBookFilter)) entryBooks.push(entryBookFilter)
  const entryFilterLocked = locked || edit !== null || deletion !== null
  const pendingAdd = pending?.kind === 'add' ? pending.body : null
  const submitDay = pendingAdd?.day ?? (day.state === 'ready' ? day.data.day : null)
  const describeWriteError = Boolean(pendingAdd && error)
  const showBookSearch = (books?.length ?? 0) > 1
  const bookQuery = showBookSearch ? bookSearchKey(bookSearch) : ''
  const bookMatches = bookQuery
    ? books?.filter(book => bookSearchKey(book.title).includes(bookQuery) || bookSearchKey(book.author).includes(bookQuery))
    : books
  // Books already supplies the stable last-reading order, with catalogue order as fallback.
  const recentMatches = bookStats
    ? bookMatches?.filter(book => bookStats.get(book.id)?.last_read_day).slice(0, 3) ?? []
    : []
  const recentIds = new Set(recentMatches.length > 1 ? recentMatches.map(book => book.id) : [])
  const selectedBook = pendingAdd?.book_id ?? chosen
  const selectedDetails = books?.find(book => book.id === selectedBook)
  const hiddenInCatalog = selectedDetails && filteredCatalogIds !== null && !filteredCatalogIds.has(selectedBook)
  const selectedTitleKey = selectedDetails ? bookSearchKey(selectedDetails.title) : null
  const showSelectedAuthor = selectedTitleKey !== null
    && books?.some(book => book.id !== selectedBook && bookSearchKey(book.title) === selectedTitleKey)
  const selectedAuthor = selectedDetails?.author.trim()
  const volume = selectedDetails?.total_pages ?? null
  const draftPages = locked ? null : pagesValue(pages)
  const recordedPages = bookStats?.get(selectedBook)?.pages ?? 0
  const volumeWarning = volume === null || draftPages === null ? ''
    : draftPages > volume ? 'В этой записи больше страниц, чем в книге. Для перечитывания её всё равно можно сохранить.'
    : bookStats && draftPages > volume - recordedPages
      ? 'С этой записью суммарно будет больше страниц, чем в книге. Для перечитывания её всё равно можно сохранить.'
      : ''
  const pinnedTitle = bookQuery && selectedBook && !bookMatches?.some(book => book.id === selectedBook)
    ? titles.get(selectedBook) : undefined
  const visibleDay = selected ?? today
  const suggestion = !bookQuery && !locked && day.state === 'ready' && !chosen && pages === '' && !edit && !deletion
    ? suggestedBook : undefined

  // The refreshed whole day, not the filtered list or the pre-delete count, confirms emptiness.
  const mutationStatus = typeof message === 'string' ? message
    : day.state === 'loading' ? ''
      : day.state === 'ready' && day.data.day === message.deletedDay && day.data.entries.length === 0
        ? 'Запись чтения удалена. За этот день больше нет записей.'
        : 'Запись чтения удалена.'

  return <section className="reading-log" aria-labelledby="reading-heading">
    <h2 id="reading-heading" ref={heading} tabIndex={-1}>Записать чтение</h2>
    {today && <TrackingDayControls inputId="reading-day" label="День чтения по Москве" groupLabel="День чтения"
      day={visibleDay} today={today} locked={locked} onSelect={selectDay} />}
    {day.state === 'loading' && <p role="status">Загружаем записи чтения…</p>}
    {day.state === 'error' && <>
      <p className="error" role="alert">Не удалось загрузить записи чтения.</p>
      <button type="button" onClick={refresh}>Повторить загрузку чтения</button>
    </>}
    {books?.length === 0 && <>
      <p className="muted">Чтобы записать чтение, сначала добавьте книгу ниже.</p>
      {onStartFirstBook && <button type="button" onClick={onStartFirstBook}>К первой книге</button>}
    </>}
    {showBookSearch && <div className="reading-book-search">
      <label htmlFor="reading-book-search">Поиск книги для записи по названию или автору</label>
      <input id="reading-book-search" ref={bookSearchInput} type="search" autoComplete="off"
        value={bookSearch} disabled={locked || day.state !== 'ready'} onChange={event => setBookSearch(event.currentTarget.value)} />
      {bookSearch && <button type="button" disabled={locked || day.state !== 'ready'} onClick={() => {
        setBookSearch('')
        bookSearchInput.current?.focus()
      }}>Очистить поиск книги для записи</button>}
      <div role="status" className="muted">
        {bookQuery && bookMatches && books && <p>
          Найдено книг: {format(bookMatches.length)} из {format(books.length)}.
          {bookMatches.length === 0 && ' По этому запросу книг для записи не найдено.'}
        </p>}
      </div>
      {bookQuery && bookMatches?.length === 0 &&
        <button type="button" onClick={onOpenCatalog}>К каталогу книг</button>}
    </div>}
    {((books && books.length > 0) || pendingAdd) && <form aria-busy={saving} onSubmit={save}>
      <fieldset disabled={locked || day.state !== 'ready'}>
        <label htmlFor="reading-book">Книга</label>
        <select id="reading-book" required value={selectedBook}
          aria-describedby={[
            showSelectedAuthor && 'reading-selected-author',
            hiddenInCatalog && 'reading-hidden-in-catalog',
            catalogStatusFiltered && 'reading-catalog-status-scope',
            'reading-book-day-hint',
          ].filter(Boolean).join(' ') || undefined}
          onChange={event => setBookId(event.target.value)}>
          <option value="">Выберите книгу</option>
          {pendingAdd && !titles.has(pendingAdd.book_id) && <option value={pendingAdd.book_id}>Выбранная книга</option>}
          {pinnedTitle && <optgroup label="Выбрана, но не совпадает с поиском">
            <option value={selectedBook}>{pinnedTitle}</option>
          </optgroup>}
          {recentIds.size > 0 && <optgroup label="Недавно читали">
            {recentMatches.map(book => <option key={book.id} value={book.id}>{book.title} · {book.author}</option>)}
          </optgroup>}
          {bookMatches?.filter(book => !recentIds.has(book.id))
            .map(book => <option key={book.id} value={book.id}>{book.title} · {book.author}</option>)}
        </select>
        {showSelectedAuthor && <p id="reading-selected-author" className="muted hint">
          {selectedAuthor ? `Автор выбранной книги: ${selectedAuthor}` : 'Автор выбранной книги не указан.'}
        </p>}
        <div role="status" className="muted hint">
          {hiddenInCatalog && <p id="reading-hidden-in-catalog">
            Фильтры каталога скрывают выбранную книгу. В журнале она по-прежнему выбрана.
          </p>}
        </div>
        {catalogStatusFiltered && <p id="reading-catalog-status-scope" className="muted hint">
          Фильтр по статусу действует только в каталоге. Здесь можно выбрать книгу с любым статусом.
        </p>}
        <p id="reading-book-day-hint" className="muted hint">Выбор книги не меняет дату журнала.</p>
        {suggestion && <button type="button" onClick={() => {
          if (busy.current) return
          setBookId(suggestion.id)
          pagesInput.current?.focus()
        }}>Последняя книга: {suggestion.title} · {suggestion.author}</button>}
        <label htmlFor="reading-pages">Прочитано страниц</label>
        <input id="reading-pages" ref={pagesInput} required inputMode="numeric" maxLength={10} value={pages}
          aria-describedby={volume === null ? undefined : 'reading-book-volume'}
          onChange={event => setPages(event.target.value)} />
        {volume !== null && <p id="reading-book-volume" className="muted">Объём книги: {format(volume)} стр.</p>}
        <div className="muted" aria-live="polite">{volumeWarning}</div>
      </fieldset>
      {submitDay && !describeWriteError && <p id="reading-submit-day" className="muted reading-submit-day">
        День записи по Москве: <time dateTime={submitDay}>{submitDay.split('-').reverse().join('.')}</time>.
      </p>}
      <button type="submit" className="primary-action"
        aria-describedby={describeWriteError ? 'reading-write-error' : submitDay ? 'reading-submit-day' : undefined}
        disabled={saving || (pending !== null && !pendingAdd) || (!pendingAdd && day.state !== 'ready')}>
        {saving ? 'Сохраняем…' : pendingAdd ? 'Повторить запись страниц' : 'Записать страницы'}
      </button>
    </form>}
    <div role="status">{mutationStatus && <p>{mutationStatus}</p>}</div>
    {error && <p id="reading-write-error" className="error" role="alert">
      {error}{pendingAdd && <> День записи по Москве: <time dateTime={pendingAdd.day}>
        {pendingAdd.day.split('-').reverse().join('.')}
      </time>.</>}
    </p>}
    {pending && pending.kind !== 'add' && <button type="button" ref={retryMutation} disabled={saving} onClick={() => void send(pending)}>
      {pending.kind === 'delete' ? 'Повторить удаление записи' : 'Повторить исправление страниц'}
    </button>}
    {day.state === 'ready' && <div className="reading-totals" aria-label="Итог чтения за день">
      <p aria-live="polite">{day.data.entries.length ? `За день: ${format(day.data.total_pages)} стр.` : 'За этот день записей чтения нет.'}</p>
      {entries.length === 0 && <p className="muted hint">
        Страницы вносятся вручную: выберите книгу и нажмите «Записать страницы» после ввода числа.
        Смена статуса книги не записывает страницы.
      </p>}
      {entries.length > 0 && <button type="button" className="secondary" aria-controls="reading-entry-details"
        onClick={() => {
          const details = entryDetails.current
          if (!details) return
          details.open = true
          entryDetailsSummary.current?.focus()
        }}>К отдельным записям</button>}
      {day.data.totals.length > 0 && <ul aria-label="Страницы по книгам">
        {day.data.totals.map(total => <li key={total.book_id}>{label(total.book_id)}: {format(total.pages)} стр.</li>)}
      </ul>}
      {entries.length > 0 && <details id="reading-entry-details" ref={entryDetails}>
        <summary ref={entryDetailsSummary}>
          {entryBookFilter
            ? `Отдельные записи (${format(visibleEntries.length)} из ${format(entries.length)}): ${label(entryBookFilter)}`
            : `Отдельные записи (${format(entries.length)})`}
        </summary>
        {entryBooks.length > 1 && <>
          <label htmlFor="reading-entry-book-filter">Фильтр записей по книге</label>
          <select id="reading-entry-book-filter" ref={entryFilterSelect} value={entryBookFilter} disabled={entryFilterLocked}
            onChange={event => setEntryBookFilter(event.currentTarget.value)}>
            <option value="">Все книги</option>
            {entryBooks.map(id => <option key={id} value={id}>{label(id)}</option>)}
          </select>
        </>}
        <div className="habit-mark-actions reading-entry-filter-actions">
          <p className="muted" role="status">Показано записей: {format(visibleEntries.length)} из {format(entries.length)}.</p>
          {entryBookFilter && <button type="button" className="secondary" disabled={entryFilterLocked} onClick={() => {
            // The select can disappear after clearing a book with no remaining entries.
            const target = hasMultipleEntryBooks ? entryFilterSelect.current : entryDetailsSummary.current
            target?.focus()
            setEntryBookFilter('')
          }}>Сбросить фильтр записей</button>}
        </div>
        {visibleEntries.length === 0 && <p role="status">За этот день нет записей по выбранной книге.</p>}
        <ul aria-label="Записи чтения">{visibleEntries.map(entry => {
          const minute = savedMinute(entry.created_at)
          const timeId = minute ? `reading-saved-${entry.id}` : undefined
          const savedAt = minute && <small id={timeId}>Сохранено в <time dateTime={entry.created_at}>{minute}</time> МСК</small>
          return (
            <li key={entry.id}>
              {deletion?.id !== entry.id && <>
                <span>{label(entry.book_id)}: {format(entry.pages)} стр.</span>
                {savedAt && <> · {savedAt}</>}
              </>}
              {edit?.entry.id === entry.id
                ? <form className="habit-quantity-entry" onSubmit={saveEdit}>
                  <p id="reading-edit-day" className="muted reading-submit-day">
                    День записи по Москве: <time dateTime={day.data.day}>{day.data.day.split('-').reverse().join('.')}</time>.
                  </p>
                  <label htmlFor="reading-edit-pages">Исправленное число страниц</label>
                  <input id="reading-edit-pages" aria-describedby="reading-edit-day"
                    required inputMode="numeric" maxLength={10} value={edit.pages}
                    disabled={locked} onChange={event => setEdit({ ...edit, pages: event.target.value })} />
                  <button type="submit" disabled={locked}>Сохранить исправление страниц</button>
                  <button type="button" disabled={locked} onClick={() => {
                    cancelledEdit.current = entry.id
                    setEdit(null)
                    setError('')
                  }}>Отмена</button>
                </form>
                : deletion?.id === entry.id
                  ? <div className="habit-mark-actions" role="group" aria-label="Подтверждение удаления записи чтения"
                    aria-describedby="reading-delete-target">
                    <p id="reading-delete-target" className="reading-delete-target">
                      День записи по Москве: <time dateTime={day.data.day}>{day.data.day.split('-').reverse().join('.')}</time>.{' '}
                      {label(deletion.book_id)}: {format(deletion.pages)} стр.{savedAt && <> · {savedAt}</>}
                    </p>
                    <button type="button" disabled={locked} ref={button => focusDeletionControl(button, entry.id, 'cancel')}
                      onClick={() => {
                        deletionFocus.current = { entryId: entry.id, control: 'trigger' }
                        setDeletion(null)
                      }}>Отмена</button>
                    <button type="button" disabled={locked} onClick={() => void send({
                      kind: 'delete', entryId: deletion.id, day: day.data.day,
                      body: { operation_id: crypto.randomUUID(), expected_revision: deletion.revision },
                    })}>Да, удалить запись чтения</button>
                  </div>
                  : <div className="habit-mark-actions">
                    <button type="button" disabled={locked} ref={button => focusCancelledEdit(button, entry.id)}
                      aria-describedby={timeId} aria-label={`Исправить страницы: ${label(entry.book_id)} (${format(entry.pages)} стр.)`}
                      onClick={() => {
                        setDeletion(null); setEdit({ entry, pages: String(entry.pages) }); setError(''); setMessage('')
                      }}>Исправить</button>
                    <button type="button" disabled={locked} ref={button => focusDeletionControl(button, entry.id, 'trigger')}
                      aria-describedby={timeId} aria-label={`Удалить запись чтения: ${label(entry.book_id)} (${format(entry.pages)} стр.)`}
                      onClick={() => {
                        deletionFocus.current = { entryId: entry.id, control: 'cancel' }
                        setEdit(null); setDeletion(entry); setError(''); setMessage('')
                      }}>Удалить</button>
                  </div>}
            </li>)
        })}</ul>
      </details>}
    </div>}
  </section>
}
