import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { privateFetch } from './access'
import { HabitMetadataEditor } from './HabitMetadataEditor'
import { HabitStateControls } from './HabitStateControls'
import { HabitSummary } from './HabitSummary'
import { habitNameSearchKey } from './habitSearch'
import { ReadingHabit } from './ReadingHabit'
import type { ReadingBookFilter } from './ReadingSummary'
import { WalkMark } from './WalkMark'
import { ExerciseCreate } from './ExerciseCreate'
import { routineCatalogHeadingId } from './RoutineCreate'
import type { RoutineHabitChoices } from './RoutineDetails'
import { localMinute } from './time'
import { TrackingDayControls } from './TrackingDayControls'
import { earliestTrackingDay, type TrackingDate } from './trackingDate'
import { useHabitLifecycle } from './useHabitLifecycle'
import { useHabitMarks } from './useHabitMarks'
import { useHabitQuantities } from './useHabitQuantities'

type HabitKind = 'check' | 'quantity'
type HabitKindFilter = 'all' | HabitKind
type HabitSort = 'original' | 'title'
type HabitDraft = { name: string; kind: HabitKind; unit: string; description: string }
type Habit = Omit<HabitDraft, 'unit'> & { id: string; unit: string | null; created_at: string; revision?: number }
type HabitCreate = HabitDraft & { operation_id: string }
type HabitList = { state: 'loading' | 'error'; hasKnownHabits: boolean } | { state: 'ready'; habits: Habit[] }

function hasKnownHabits(list: HabitList) {
  return list.state === 'ready' ? list.habits.length > 0 : list.hasKnownHabits
}

function formatHabitQuantity({ amount, unit }: { amount: string; unit: string }) {
  return `${amount.replace('.', ',')} ${unit}`
}

const titleCollator = new Intl.Collator('ru', { sensitivity: 'accent' })
const empty: HabitDraft = { name: '', kind: 'check', unit: '', description: '' }

export function Habits({ csrfToken, openBooks, trackingDate, readingBookFilter, onReadingBookFilter }: {
  readingBookFilter: ReadingBookFilter | null; onReadingBookFilter: (filter: ReadingBookFilter | null) => void
  trackingDate: TrackingDate
  csrfToken: () => Promise<string>; openBooks: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  const [list, setList] = useState<HabitList>({ state: 'loading', hasKnownHabits: false })
  const [editingId, setEditingId] = useState<string | null>(null)
  const [metadataResult, setMetadataResult] = useState<'saved' | 'conflict' | 'missing' | null>(null)
  const [search, setSearch] = useState('')
  const [kindFilter, setKindFilter] = useState<HabitKindFilter>('all')
  const [sort, setSort] = useState<HabitSort>('original')
  const searchField = useRef<HTMLInputElement>(null)
  const [showArchived, setShowArchived] = useState(false)
  const archiveToggle = useRef<HTMLButtonElement>(null)
  const focusArchiveToggle = useRef(false)
  const [readingLocked, setReadingLocked] = useState(false)
  const [walkLocked, setWalkLocked] = useState(false)
  const [routineSummaryVersion, setRoutineSummaryVersion] = useState(0)
  const [routineShortcutHost, setRoutineShortcutHost] = useState<HTMLDivElement | null>(null)
  const [linkedMarksVersion, setLinkedMarksVersion] = useState(0)
  const [version, setVersion] = useState(0)
  const [draft, setDraft] = useState<HabitDraft>(empty)
  const [pending, setPending] = useState<HabitCreate | null>(null)
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)
  const dayField = useRef<HTMLInputElement>(null)
  const summaryFocusDay = useRef<string | null>(null)
  const listHeading = useRef<HTMLHeadingElement>(null)
  const editButtons = useRef(new Map<string, HTMLButtonElement>())
  const focusAfterCancel = useRef<string | null>(null)
  const quantityEditButtons = useRef(new Map<string, HTMLButtonElement>())
  const quantityFocusAfterCancel = useRef<string | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const hasHabits = list.state === 'ready' && list.habits.length > 0
  const hasQuantityHabits = list.state === 'ready' && list.habits.some(habit => habit.kind === 'quantity')
  const { marks, generation: markGeneration, today, selectedDay, selectDay, refresh: refreshMarks, pending: pendingMark, saving: savingMark,
    error: markError, mark, retry: retryMark } = useHabitMarks(true, csrfToken, trackingDate)
  const quantity = useHabitQuantities(hasQuantityHabits ? selectedDay : '', csrfToken)
  const lifecycle = useHabitLifecycle(hasHabits ? selectedDay : '', version, csrfToken)
  const lifecycleLocked = lifecycle.saving || lifecycle.pending !== null
  const diaryLocked = readingLocked || walkLocked || savingMark || pendingMark !== null || quantity.saving || quantity.pending !== null
  const dayLocked = diaryLocked || lifecycleLocked
  const quantityDraftOpen = quantity.edit !== null || quantity.deletion !== null
  const quantitiesLocked = marks.state !== 'ready' || quantity.saving || quantity.pending !== null || lifecycleLocked
  const states = lifecycle.current?.state === 'ready' ? lifecycle.current.data : null
  const stateById = new Map(states?.habits.map(entry => [entry.habit_id, entry]))
  const checkHabits = list.state === 'ready' ? list.habits.filter(habit => habit.kind === 'check') : []
  const names = new Map<string, number>()
  const seen = new Map<string, number>()
  const labelsById = new Map<string, string>()
  for (const habit of checkHabits) names.set(habit.name, (names.get(habit.name) ?? 0) + 1)
  for (const habit of checkHabits) {
    const index = (seen.get(habit.name) ?? 0) + 1
    seen.set(habit.name, index)
    labelsById.set(habit.id, (names.get(habit.name) ?? 0) > 1
      ? `${habit.name} (${index})${habit.description ? ` · ${habit.description}` : ''}`
      : habit.name)
  }

  let routineHabitChoices: RoutineHabitChoices = {state: 'loading'}
  if (list.state === 'error' || lifecycle.current?.state === 'error' || marks.state === 'error') {
    routineHabitChoices = {state: 'error'}
  } else if (list.state === 'ready') {
    if (checkHabits.length === 0) routineHabitChoices = {state: 'ready', options: []}
    else if (states?.day === selectedDay && lifecycle.fresh && !lifecycleLocked && !savingMark && !pendingMark
      && marks.state === 'ready' && marks.data.day === selectedDay) {
      const occupied = new Set(marks.data.marks.map(mark => mark.habit_id))
      routineHabitChoices = {state: 'ready', options: [...labelsById].flatMap(([id, label]) =>
        stateById.get(id)?.status === 'active' && !occupied.has(id) ? [{id, label}] : [])}
    }
  }
  const archived = states?.habits.filter(entry => entry.status === 'archived').length ?? 0
  const archiveOpen = showArchived && archived > 0
  const query = habitNameSearchKey(search)
  const searchScope = archiveOpen ? 'Поиск включает архивные привычки.'
    : archived > 0 && query ? 'Архив закрыт и не участвует в поиске.' : null
  const filtersLocked = editingId !== null || quantity.saving || quantity.pending !== null
    || quantity.edit !== null || quantity.deletion !== null
  const nonArchived = list.state === 'ready'
    ? list.habits.filter(habit => stateById.get(habit.id)?.status !== 'archived') : []
  const matchesName = (habit: Habit) => !query || habitNameSearchKey(habit.name).includes(query)
  const matches = (habit: Habit) => (kindFilter === 'all' || habit.kind === kindFilter) && matchesName(habit)
  const visibleHabits = list.state === 'ready' ? list.habits.filter(habit => {
    if (habit.id === editingId || habit.id === quantity.pending?.habitId) return true
    if (stateById.get(habit.id)?.status === 'archived') return archiveOpen && matchesName(habit)
    return matches(habit)
  }) : []
  const isActive = (habit: Habit) => stateById.get(habit.id)?.status === 'active'
  const confirmedHabits = list.state === 'ready' && lifecycle.fresh && !lifecycleLocked
    && states?.day === selectedDay && list.habits.every(habit => stateById.has(habit.id)) ? list.habits : null
  const showArchiveShortcut = !archiveOpen && Boolean(query)
    && confirmedHabits?.some(habit => stateById.get(habit.id)?.status === 'archived')
  const archiveShortcutLocked = dayLocked || filtersLocked || saving || pending !== null
  const activeHabitsForCount = query || kindFilter !== 'all' ? confirmedHabits?.filter(isActive) : null
  const archivedHabitsForCount = archiveOpen && query
    ? confirmedHabits?.filter(habit => stateById.get(habit.id)?.status === 'archived') : null
  const archiveMatchCount = archivedHabitsForCount?.filter(matchesName).length
  const sortedActive = sort === 'title' ? visibleHabits.filter(isActive)
    .sort((first, second) => titleCollator.compare(first.name, second.name)).values() : null
  // Only active cards exchange positions; other visible cards keep their slots.
  const orderedHabits = sortedActive
    ? visibleHabits.map(habit => isActive(habit) ? sortedActive.next().value ?? habit : habit)
    : visibleHabits

  useLayoutEffect(() => {
    if (!archiveOpen || !focusArchiveToggle.current) return
    focusArchiveToggle.current = false
    archiveToggle.current?.focus()
  }, [archiveOpen])

  useLayoutEffect(() => {
    const target = summaryFocusDay.current
    summaryFocusDay.current = null
    if (target === selectedDay && !dayLocked) dayField.current?.focus()
  }, [selectedDay, dayLocked])

  useLayoutEffect(() => {
    const habitId = focusAfterCancel.current
    if (editingId !== null || habitId === null) return
    focusAfterCancel.current = null
    const button = editButtons.current.get(habitId)
    if (button && !button.disabled) button.focus()
    else listHeading.current?.focus()
  }, [editingId])

  useLayoutEffect(() => {
    const id = quantityFocusAfterCancel.current
    if (quantity.edit !== null || id === null) return
    quantityFocusAfterCancel.current = null
    const button = quantityEditButtons.current.get(id)
    if (button && !button.disabled && button.closest('details')?.open) button.focus()
    else listHeading.current?.focus()
  }, [quantity.edit])

  useEffect(() => {
    const controller = new AbortController()
    async function read() {
      try {
        const response = await privateFetch('/api/habits', { signal: controller.signal })
        if (!response.ok) throw new Error()
        const habits: Habit[] = await response.json()
        if (!controller.signal.aborted) setList({ state: 'ready', habits })
      } catch {
        if (!controller.signal.aborted) setList(previous => ({ state: 'error', hasKnownHabits: hasKnownHabits(previous) }))
      }
    }
    void read()
    return () => controller.abort()
  }, [version])

  function refresh() {
    setList(previous => ({ state: 'loading', hasKnownHabits: hasKnownHabits(previous) }))
    setVersion(current => current + 1)
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current || editingId) return
    const name = draft.name.trim()
    const unit = draft.unit.trim()
    if (!pending && (!name || (draft.kind === 'quantity' && !unit))) {
      setError(!name ? 'Введите название привычки.' : 'Укажите единицу измерения.')
      return
    }
    const input = pending ?? { ...draft, name, unit, description: draft.description.trim(), operation_id: crypto.randomUUID() }
    busy.current = true
    setSaving(true)
    setMessage('')
    setError('')
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const response = await privateFetch('/api/habits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ ...input, unit: input.kind === 'quantity' ? input.unit : null }),
      })
      if (response.ok) {
        setPending(null)
        setDraft(empty)
        setMessage('Привычка добавлена.')
        refresh()
        return
      }
      if ([400, 403, 409, 413, 422].includes(response.status)) {
        const details: { message?: string } | null = await response.json().catch(() => null)
        if (!pending || response.status === 409) setPending(null)
        setError(details?.message ?? 'Не удалось сохранить привычку. Проверьте данные.')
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

  function selectTrackingDay(day: string | null) {
    if (dayLocked) return
    quantity.cancelEdit()
    selectDay(day)
  }

  function openDay(day: string) {
    if (dayLocked || !today || day < earliestTrackingDay || day > today) return false
    if (day !== selectedDay) selectTrackingDay(day)
    return true
  }

  return <div className="habit-layout">
    <section aria-labelledby="habit-list-heading">
      <h2 id="habit-list-heading" ref={listHeading} tabIndex={-1}>Мои привычки</h2>
      {today && <TrackingDayControls inputRef={dayField} inputId="habit-day" label="День по Москве:" groupLabel="День привычек"
        day={selectedDay} today={today} locked={dayLocked}
        onSelect={selectTrackingDay}
        onRefresh={() => {
          refreshMarks()
          quantity.refresh()
          // Retry the catalog too when the routine picker could not load it.
          if (list.state === 'error') refresh()
          else lifecycle.refresh()
          setLinkedMarksVersion(current => current + 1)
        }} />}
      {today && selectedDay && <div className="habit-mark-actions">
        <button type="button" className="secondary" onClick={() => {
          const heading = document.getElementById(routineCatalogHeadingId)
          heading?.focus({ preventScroll: true })
          heading?.scrollIntoView({ block: 'center' })
        }}>К комплексам</button>
      </div>}
      {selectedDay && <WalkMark day={selectedDay} refreshVersion={linkedMarksVersion} routineVersion={routineSummaryVersion}
        onToday={() => { if (!quantityDraftOpen) selectTrackingDay(null) }}
        quantityDraftOpen={quantityDraftOpen} dayLocked={dayLocked || !today} csrfToken={csrfToken} onLockChange={setWalkLocked}
        routineShortcutRef={setRoutineShortcutHost} />}
      {selectedDay && <ReadingHabit day={selectedDay} refreshVersion={linkedMarksVersion}
        csrfToken={csrfToken} onLockChange={setReadingLocked} openBooks={openBooks}
        dayLocked={dayLocked || !today} openDay={openDay}
        readingBookFilter={readingBookFilter} onReadingBookFilter={onReadingBookFilter} />}
      <ExerciseCreate routineShortcutHost={routineShortcutHost} routineHabits={{ choices: routineHabitChoices, labelsById }} csrfToken={csrfToken} day={today ? selectedDay : ''} refreshVersion={linkedMarksVersion}
        dayNavigation={{ locked: dayLocked || !today, select: openDay }}
        onCompletionChanged={refreshHabits => {
          setRoutineSummaryVersion(current => current + 1)
          if (refreshHabits) refreshMarks()
        }} />
      {hasKnownHabits(list) && selectedDay && <HabitSummary day={selectedDay}
        version={`${version}/${markGeneration}/${quantity.version}/${lifecycle.generation}`}
        dayLocked={dayLocked || !today || list.state !== 'ready'} openDay={day => {
          if (!openDay(day)) return false
          if (day === selectedDay) dayField.current?.focus()
          else summaryFocusDay.current = day
          return true
        }} />}
      {marks.state === 'loading' && <p role="status">Загружаем день…</p>}
      {marks.state === 'error' && <>
        <p role="alert" className="error">Не удалось загрузить отметки.</p>
        <button type="button" onClick={refreshMarks}>Повторить загрузку отметок</button>
      </>}
      {hasQuantityHabits && selectedDay && quantity.current.state === 'loading' && <p role="status">Загружаем значения…</p>}
      {hasQuantityHabits && selectedDay && quantity.current.state === 'error' && <>
        <p role="alert" className="error">Не удалось загрузить количественные записи.</p>
        <button type="button" onClick={quantity.refresh}>Повторить загрузку значений</button>
      </>}
      {markError && <p role="alert" className="error">{markError}</p>}
      {pendingMark && <button type="button" disabled={savingMark} onClick={retryMark}>Повторить отметку</button>}
      {hasHabits && selectedDay && !lifecycle.current && <p role="status">Загружаем состояния привычек…</p>}
      {lifecycle.current?.state === 'error' && <>
        <p role="alert" className="error">Не удалось загрузить состояния привычек.</p>
        <button type="button" onClick={lifecycle.refresh}>Повторить загрузку состояний</button>
      </>}
      {lifecycle.error && <p role="alert" className="error">{lifecycle.error}</p>}
      {lifecycle.pending && <button type="button" disabled={lifecycle.saving} onClick={lifecycle.retry}>Повторить изменение состояния</button>}
      {hasHabits && (nonArchived.length > 0 || archiveOpen || search || kindFilter !== 'all') && <div>
        <label htmlFor="habit-search">Поиск привычки по названию</label>
        <input id="habit-search" ref={searchField} type="search" autoComplete="off" value={search}
          aria-describedby={searchScope ? 'habit-search-scope' : undefined}
          disabled={filtersLocked} onChange={event => setSearch(event.currentTarget.value)} />
        {searchScope && <p className="muted" id="habit-search-scope">{searchScope}</p>}
        {showArchiveShortcut && <div className="habit-mark-actions">
          <button type="button" disabled={archiveShortcutLocked} onClick={() => {
            if (archiveShortcutLocked) return
            focusArchiveToggle.current = true
            setShowArchived(true)
          }}>Открыть архив</button>
        </div>}
        {search && <button type="button" disabled={filtersLocked} onClick={() => {
          setSearch('')
          searchField.current?.focus()
        }}>Очистить поиск</button>}
        <label htmlFor="habit-kind-filter">Тип привычки</label>
        <select id="habit-kind-filter" disabled={filtersLocked} value={kindFilter} onChange={event => {
          const value = event.currentTarget.value
          setKindFilter(value === 'check' || value === 'quantity' ? value : 'all')
        }}>
          <option value="all">Все типы</option>
          <option value="check">Отметка</option>
          <option value="quantity">Количество</option>
        </select>
        {nonArchived.length > 0 && <>
          <label htmlFor="habit-sort">Порядок привычек</label>
          <select id="habit-sort" value={sort} disabled={filtersLocked || !states}
            onChange={event => setSort(event.currentTarget.value === 'title' ? 'title' : 'original')}>
            <option value="original">Исходный порядок</option>
            <option value="title">По названию</option>
          </select>
        </>}
        {kindFilter !== 'all' && <button type="button" disabled={filtersLocked} onClick={() => {
          setSearch('')
          setKindFilter('all')
          if (nonArchived.length > 0 || archiveOpen) searchField.current?.focus()
          else listHeading.current?.focus()
        }}>Сбросить фильтры</button>}
      </div>}
      <div role="status" className="muted">
        {activeHabitsForCount && <p>Показано активных привычек: {activeHabitsForCount.filter(matches).length.toLocaleString('ru-RU')} из {activeHabitsForCount.length.toLocaleString('ru-RU')}.</p>}
      </div>
      {(query || kindFilter !== 'all') && list.state === 'ready' && !nonArchived.some(matches) &&
        <p role="status" className="muted">{kindFilter === 'all'
          ? 'Среди привычек вне архива ничего не найдено.'
          : query ? 'Нет привычек с таким названием и типом вне архива.' : 'Нет привычек выбранного типа вне архива.'}</p>}
      {archived > 0 && <button ref={archiveToggle} type="button" aria-expanded={showArchived} disabled={lifecycleLocked}
        onClick={() => setShowArchived(value => !value)}>{showArchived ? 'Скрыть архив' : `Показать архив (${archived})`}</button>}
      <div role="status" className="muted">
        {archivedHabitsForCount && archiveMatchCount !== undefined && <>
          <p>Показано архивных привычек: {archiveMatchCount.toLocaleString('ru-RU')} из {archivedHabitsForCount.length.toLocaleString('ru-RU')}.</p>
          {archiveMatchCount === 0 && <p>В архиве ничего не найдено.</p>}
        </>}
      </div>
      {metadataResult === 'saved' && <p role="status">Карточка привычки сохранена.</p>}
      {metadataResult === 'conflict' && <p className="error" role="alert">
        Карточка уже изменилась. Дождитесь обновления списка и откройте её снова.
      </p>}
      {metadataResult === 'missing' && <p className="error" role="alert">Привычка больше недоступна.</p>}
      {list.state === 'loading' && <p role="status">Загружаем привычки…</p>}
      {list.state === 'error' && <>
        <p role="alert" className="error">Не удалось загрузить список привычек.</p>
        <button type="button" onClick={refresh}>Повторить загрузку</button>
      </>}
      {list.state === 'ready' && (list.habits.length === 0
        ? <p className="muted">Здесь появятся добавленные привычки.</p>
        : orderedHabits.length > 0 && <ul className="habit-list" aria-label="Список привычек на день">
          {orderedHabits.map(habit => {
            const entry = stateById.get(habit.id)
            const inactive = entry?.status === 'paused' || entry?.status === 'archived'
            const createdDay = localMinute(habit.created_at).slice(0, 10)
            const markAvailable = marks.state === 'ready' && createdDay <= marks.data.day
            const quantityData = quantity.current.state === 'ready' ? quantity.current.data : null
            const totals = quantityData?.totals.filter(item => item.habit_id === habit.id) ?? []
            const entries = quantityData?.quantities.filter(item => item.habit_id === habit.id) ?? []
            const dayMark = habit.kind === 'check' && marks.state === 'ready'
              ? marks.data.marks.find(item => item.habit_id === habit.id) : undefined
            const status = dayMark?.status
            return <li key={habit.id}>
              <strong>{habit.name}</strong>
              <span className="muted">{habit.kind === 'quantity' ? `Количество · ${habit.unit}` : 'Отметка'}</span>
              {habit.description && <p>{habit.description}</p>}
              {habit.revision !== undefined && (editingId === habit.id
                ? <HabitMetadataEditor habit={{ ...habit, revision: habit.revision }} csrfToken={csrfToken}
                  onCancel={() => {
                    focusAfterCancel.current = habit.id
                    setEditingId(null)
                  }}
                  onComplete={outcome => {
                    setEditingId(null)
                    setMetadataResult(outcome)
                    listHeading.current?.focus()
                    refresh()
                  }} />
                : <div className="habit-mark-actions">
                  <button type="button" disabled={editingId !== null || saving || pending !== null}
                    ref={node => {
                      if (node) editButtons.current.set(habit.id, node)
                      else editButtons.current.delete(habit.id)
                    }}
                    aria-label={`Изменить карточку: ${habit.name}`}
                    onClick={() => {
                      if (busy.current) return
                      setMetadataResult(null)
                      setEditingId(habit.id)
                    }}>Изменить карточку</button>
                </div>)}
              {entry && states && <HabitStateControls entry={entry} name={habit.name} effectiveDay={states.next_effective_day}
                locked={dayLocked || !lifecycle.fresh} schedule={status => lifecycle.schedule(entry, status)} />}
              {habit.kind === 'check' && !inactive && marks.state === 'ready' && (!markAvailable
                ? <p className="muted">В этот день привычки ещё не было.</p> : <>
                <p className="habit-mark-status" role="status">
                  {status === 'done' ? 'Выполнено' : status === 'not_done' ? 'Не выполнено' : 'Нет записи'}
                </p>
                {dayMark?.source === 'routine_completion'
                  ? <p className="muted">
                    Отмечено выполнением комплекса. Измените отметку в разделе «Комплексы упражнений».
                  </p>
                  : <div className="habit-mark-actions" role="group" aria-label={`Отметка: ${habit.name}`}>
                    <button type="button" aria-pressed={status === 'done'} disabled={savingMark || pendingMark !== null || lifecycleLocked}
                      onClick={() => mark(habit.id, 'done')}>Выполнено</button>
                    <button type="button" aria-pressed={status === 'not_done'} disabled={savingMark || pendingMark !== null || lifecycleLocked}
                      onClick={() => mark(habit.id, 'not_done')}>Не выполнено</button>
                    {status && <button type="button" disabled={savingMark || pendingMark !== null || lifecycleLocked}
                      onClick={() => mark(habit.id, null)}>Снять отметку</button>}
                  </div>}
              </>)}
              {habit.kind === 'quantity' && quantityData && (createdDay > quantityData.day
                ? <p className="muted">В этот день привычки ещё не было.</p> : <>
                {(!inactive || totals.length > 0) && <p className="habit-mark-status" role="status">{totals.length
                  ? `За день: ${totals.map(formatHabitQuantity).join(' · ')}` : 'Нет записей'}</p>}
                {entries.length > 0 && <details className="habit-quantity-details">
                  <summary>Записи за день ({entries.length})</summary>
                  <ul className="habit-quantity-records" role="list" aria-label="Количественные записи за день">{entries.map(item => <li key={item.id}>
                    <span>{formatHabitQuantity(item)}</span>
                    {quantity.edit?.id === item.id
                      ? <form className="habit-quantity-entry" onSubmit={event => { event.preventDefault(); quantity.saveEdit() }}>
                        <label htmlFor={`edit-${item.id}`}>Исправленное количество ({item.unit})</label>
                        <input id={`edit-${item.id}`} type="text" inputMode="decimal" required maxLength={32}
                          disabled={quantitiesLocked} value={quantity.edit.amount}
                          onChange={event => quantity.changeEdit(event.target.value)} />
                        <button type="submit" disabled={quantitiesLocked}>Сохранить исправление</button>
                        <button type="button" disabled={quantitiesLocked} onClick={() => {
                          quantityFocusAfterCancel.current = item.id
                          quantity.cancelEdit()
                        }}>Отмена</button>
                      </form>
                      : quantity.deletion?.id === item.id
                        ? <div className="habit-mark-actions" role="group" aria-label="Подтверждение удаления">
                          <button type="button" disabled={quantitiesLocked} onClick={quantity.confirmDelete}>Удалить запись</button>
                          <button type="button" disabled={quantitiesLocked} onClick={quantity.cancelEdit}>Отмена</button>
                        </div>
                        : <div className="habit-mark-actions">
                          <button type="button" disabled={quantitiesLocked} onClick={() => quantity.startEdit(item)}
                            ref={node => {
                              if (node) quantityEditButtons.current.set(item.id, node)
                              else quantityEditButtons.current.delete(item.id)
                            }}
                            aria-label={`Исправить запись: ${formatHabitQuantity(item)}`}>Исправить</button>
                          <button type="button" disabled={quantitiesLocked} onClick={() => quantity.startDelete(item)}
                            aria-label={`Удалить запись: ${formatHabitQuantity(item)}`}>Удалить</button>
                        </div>}
                  </li>)}</ul>
                </details>}
                {!inactive && <form className="habit-quantity-entry" onSubmit={event => { event.preventDefault(); quantity.add(habit.id) }}>
                  <label htmlFor={`amount-${habit.id}`}>Количество ({habit.unit})</label>
                  <input id={`amount-${habit.id}`} type="text" inputMode="decimal" required maxLength={32}
                    disabled={quantitiesLocked}
                    value={quantity.amount(habit.id)} onChange={event => quantity.change(habit.id, event.target.value)} />
                  <button type="submit" disabled={quantitiesLocked}>Записать количество</button>
                </form>}
              </>)}
              {quantity.error?.habitId === habit.id && <p className="error" role="alert">{quantity.error.text}</p>}
              {quantity.pending?.habitId === habit.id && <button type="button" disabled={quantity.saving} onClick={quantity.retry}>{quantity.pending.kind === 'delete' ? 'Повторить удаление' : quantity.pending.kind === 'edit' ? 'Повторить исправление' : 'Повторить запись количества'}</button>}
            </li>
          })}
        </ul>)}
    </section>
    <section aria-labelledby="habit-create-heading">
      <h2 id="habit-create-heading">Новая привычка</h2>
      <form onSubmit={create} aria-busy={saving}>
        <fieldset disabled={saving || pending !== null || editingId !== null}>
          <label htmlFor="habit-name">Название</label>
          <input id="habit-name" required maxLength={120} placeholder="Например, прогулка"
            value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} />
          <label htmlFor="habit-kind">Как отслеживать</label>
          <select id="habit-kind" value={draft.kind}
            onChange={event => setDraft({ ...draft, kind: event.target.value === 'quantity' ? 'quantity' : 'check' })}>
            <option value="check">Отметка</option>
            <option value="quantity">Количество</option>
          </select>
          {draft.kind === 'quantity' && <>
            <label htmlFor="habit-unit">Единица измерения</label>
            <input id="habit-unit" required maxLength={40} aria-describedby="habit-unit-help"
              value={draft.unit} onChange={event => setDraft({ ...draft, unit: event.target.value })} />
            <p id="habit-unit-help" className="muted">Например: минуты, страницы, разы.</p>
          </>}
          <label htmlFor="habit-description">Описание (необязательно)</label>
          <textarea id="habit-description" rows={2} maxLength={500}
            value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} />
        </fieldset>
        <button className="primary-action" type="submit" disabled={saving || editingId !== null}>
          {saving ? 'Сохраняем…' : pending ? 'Повторить сохранение' : 'Добавить привычку'}
        </button>
        {message && <p role="status">{message}</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </section>
  </div>
}
