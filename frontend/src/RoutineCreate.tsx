import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { privateFetch } from './access'
import { RoutineDetails, routineSummaryId, type RoutineDayNavigation, type RoutineHabits } from './RoutineDetails'

type Exercise = { id: string; name: string; kind: 'repetitions' | 'time' | 'check' }
type RoutineItem = { exercise_id: string; planned_count: number | null }
type SavedRoutine = { id: string; name: string; revision: number; items: RoutineItem[] }
type RoutineWrite = { operation_id: string; name: string; items: RoutineItem[] }
type ItemsWrite = { operation_id: string; expected_revision: number; items: RoutineItem[] }
type ItemsEditMode = 'order' | 'plan' | 'append' | 'remove'
type EditMode = ItemsEditMode | 'name'
type NameWrite = { operation_id: string; expected_revision: number; name: string }
type DraftItem = { key: number; exercise: Exercise; count: string }
type RoutineState = { state: 'loading' | 'error' } | { state: 'ready'; rows: SavedRoutine[] }
export const routineCatalogHeadingId = 'routine-catalog-heading'
const path = '/api/activity/routines'
const maxPlan = 1_000_000
const maxItems = 100
const draftExerciseMeasure = {
  repetitions: 'повторения',
  time: 'время в секундах',
  check: 'отметка без числа',
} satisfies Record<Exercise['kind'], string>
const searchKey = (text: string) => text.normalize('NFC').trim().toLowerCase()

function namesWithDifferentMeasures(exercises: readonly Exercise[]) {
  const firstKind = new Map<string, Exercise['kind']>()
  const mixed = new Set<string>()
  for (const exercise of exercises) {
    const name = searchKey(exercise.name)
    const kind = firstKind.get(name)
    if (kind === undefined) firstKind.set(name, exercise.kind)
    else if (kind !== exercise.kind) mixed.add(name)
  }
  return mixed
}
const itemEdits = {
  order: {
    trigger: 'Изменить порядок', title: 'Порядок упражнений', saved: 'Порядок упражнений сохранён.',
    save: 'Сохранить порядок', retry: 'Повторить сохранение порядка', cancel: 'Отменить правку порядка',
    stale: 'Не удалось сохранить порядок.', rejected: 'Порядок не сохранён. Проверьте состав и попробуйте ещё раз.',
  },
  plan: {
    trigger: 'Изменить план', title: 'План упражнений', saved: 'План упражнений сохранён.',
    save: 'Сохранить план', retry: 'Повторить сохранение плана', cancel: 'Отменить правку плана',
    stale: 'Не удалось сохранить план.', rejected: 'План не сохранён. Проверьте значения и попробуйте ещё раз.',
  },
  append: {
    trigger: 'Добавить упражнение', title: 'Добавление упражнения', saved: 'Упражнение добавлено в комплекс.',
    save: 'Сохранить добавление', retry: 'Повторить сохранение добавления', cancel: 'Отменить добавление',
    stale: 'Не удалось добавить упражнение.', rejected: 'Упражнение не добавлено. Проверьте выбор и попробуйте ещё раз.',
  },
  remove: {
    trigger: 'Убрать упражнение', title: 'Удаление позиции из комплекса', saved: 'Упражнение убрано из комплекса.',
    save: 'Сохранить удаление', retry: 'Повторить сохранение удаления', cancel: 'Отменить удаление',
    stale: 'Не удалось убрать упражнение.', rejected: 'Упражнение не убрано. Проверьте выбор и попробуйте ещё раз.',
  },
} satisfies Record<ItemsEditMode, Record<string, string>>

function isRoutineItem(value: unknown): value is RoutineItem {
  return typeof value === 'object' && value !== null
    && 'exercise_id' in value && typeof value.exercise_id === 'string'
    && 'planned_count' in value && (value.planned_count === null || (
      typeof value.planned_count === 'number' && Number.isInteger(value.planned_count)
      && value.planned_count >= 1 && value.planned_count <= maxPlan
    ))
}

function isSavedRoutine(value: unknown): value is SavedRoutine {
  return typeof value === 'object' && value !== null
    && 'id' in value && typeof value.id === 'string'
    && 'name' in value && typeof value.name === 'string'
    && 'revision' in value && typeof value.revision === 'number'
    && Number.isSafeInteger(value.revision) && value.revision >= 1
    && 'items' in value && Array.isArray(value.items) && value.items.length >= 1
    && value.items.length <= maxItems && value.items.every(isRoutineItem)
}

function unit(kind: Exercise['kind']) {
  return kind === 'time' ? 'сек' : kind === 'repetitions' ? 'повт.' : null
}

function invalidPlan(count: string) {
  return count !== '' && (!/^\d+$/.test(count) || +count < 1 || +count > maxPlan)
}

export function RoutineCreate({ exercises, day, refreshVersion, csrfToken, onCompletionChanged, routineHabits, dayNavigation, onOpenExerciseCatalog, onVisibleOpenChange,
  onOpenExerciseForm, exerciseFormOpen, exerciseFormLocked, routineShortcutHost }: {
  routineShortcutHost: HTMLDivElement | null
  routineHabits: RoutineHabits
  dayNavigation: RoutineDayNavigation
  onOpenExerciseCatalog: () => void
  onVisibleOpenChange: (open: boolean) => void
  onOpenExerciseForm: () => void
  exerciseFormOpen: boolean
  exerciseFormLocked: boolean
  onCompletionChanged: (refreshHabits: boolean) => void
  day: string
  refreshVersion: number
  exercises: readonly Exercise[] | null
  csrfToken: () => Promise<string>
}) {
  const [state, setState] = useState<RoutineState>({state: 'loading'})
  const [reload, setReload] = useState(0)
  const [query, setQuery] = useState('')
  const [shortcut, setShortcut] = useState<string | null>(null)
  const [completionEdits, setCompletionEdits] = useState<ReadonlySet<string>>(() => new Set())
  const search = useRef<HTMLInputElement>(null)
  const focusSearch = useCallback(() => search.current?.focus(), [])
  const searchTerm = searchKey(query)
  const completionEditChanged = useCallback((id: string, active: boolean) => {
    setCompletionEdits(current => {
      if (current.has(id) === active) return current
      const next = new Set(current)
      if (active) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  const [openRoutines, setOpenRoutines] = useState<ReadonlySet<string>>(() => new Set())
  const routineOpenChanged = useCallback((id: string, expanded: boolean) => {
    setOpenRoutines(current => {
      if (current.has(id) === expanded) return current
      const next = new Set(current)
      if (expanded) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  const [editing, setEditing] = useState<{ id: string; mode: EditMode } | null>(null)
  const [editSaved, setEditSaved] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [sourceName, setSourceName] = useState<string | null>(null)
  const [exerciseId, setExerciseId] = useState('')
  const [exerciseQuery, setExerciseQuery] = useState('')
  const exerciseSearch = useRef<HTMLInputElement>(null)
  const [items, setItems] = useState<DraftItem[]>([])
  const [showPlanError, setShowPlanError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [pending, setPending] = useState<RoutineWrite | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const nextId = useRef(0)
  const busy = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const draftForm = useRef<HTMLFormElement>(null)
  const draftMoveFocus = useRef<string | null>(null)
  const firstInvalidPlan = items.find(row => invalidPlan(row.count))
  const showEmptyPlanHint = items.some(row => unit(row.exercise.kind) !== null)
    && items.every(row => row.count === '')
  const locked = saving || pending !== null
  const byId = new Map(exercises?.map(exercise => [exercise.id, exercise]))
  const mixedExerciseNames = namesWithDifferentMeasures(exercises ?? [])
  const exerciseTerm = searchKey(exerciseQuery)
  const exerciseOptions = exercises?.filter(row => searchKey(row.name).includes(exerciseTerm)) ?? []
  const selected = exerciseOptions.find(row => row.id === exerciseId)
  const draftExerciseCounts = new Map<string, number>()
  for (const {exercise} of items) {
    draftExerciseCounts.set(exercise.id, (draftExerciseCounts.get(exercise.id) ?? 0) + 1)
  }
  const draftPickerLocked = locked || items.length >= maxItems
  const matches = (name: string) => !searchTerm || searchKey(name).includes(searchTerm)
  const historyVariants = state.state === 'ready' ? describeRoutineVariants(state.rows, byId) : new Map<string, string>()
  const pinned = (id: string) => editing?.id === id || completionEdits.has(id)
  const matchCount = state.state === 'ready' ? state.rows.filter(row => matches(row.name)).length : null
  const noneMatch = matchCount === 0
  const hasPinnedOutside = state.state === 'ready' && state.rows.some(row => !matches(row.name) && pinned(row.id))

  const hasVisibleOpenRoutine = state.state === 'ready' &&
    state.rows.some(row => openRoutines.has(row.id) && (matches(row.name) || pinned(row.id)))
  useEffect(() => {
    onVisibleOpenChange(hasVisibleOpenRoutine)
  }, [hasVisibleOpenRoutine, onVisibleOpenChange])

  useEffect(() => {
    const controller = new AbortController()
    setState({state: 'loading'})
    async function read() {
      try {
        const response = await privateFetch(path, {signal: controller.signal})
        if (!response.ok) throw new Error()
        const rows: unknown = await response.json()
        if (!Array.isArray(rows) || !rows.every(isSavedRoutine)) throw new Error()
        if (!controller.signal.aborted) setState({state: 'ready', rows})
      } catch {
        if (!controller.signal.aborted) setState({state: 'error'})
      }
    }
    void read()
    return () => controller.abort()
  }, [reload])

  useEffect(() => { if (open) nameInput.current?.focus() }, [open])

  useLayoutEffect(() => {
    const target = draftMoveFocus.current
    if (!target) return
    draftMoveFocus.current = null
    draftForm.current?.querySelector<HTMLButtonElement>(`[data-draft-move="${target}"]`)?.focus()
  }, [items])

  useLayoutEffect(() => {
    if (shortcut === null) return
    const target = document.getElementById(routineSummaryId(shortcut))
    if (target?.parentElement instanceof HTMLDetailsElement && !target.closest('[hidden]')) {
      target.parentElement.open = true
      target.focus({preventScroll: true})
      target.scrollIntoView({block: 'center'})
    }
    setShortcut(null)
  }, [shortcut])

  function moveDraft(key: number, step: -1 | 1) {
    if (busy.current || locked) return
    const index = items.findIndex(item => item.key === key)
    const target = index + step
    if (index < 0 || target < 0 || target >= items.length) return
    const next = [...items]
    next[index] = items[target]
    next[target] = items[index]
    const edge = target + step < 0 || target + step >= next.length
    draftMoveFocus.current = `${key}:${edge ? -step : step}`
    setItems(next)
  }

  function updateRow(next: SavedRoutine) {
    setState(current => current.state === 'ready'
      ? {state: 'ready', rows: current.rows.map(item => item.id === next.id ? next : item)}
      : current)
  }

  function openDraft() {
    if (open) {
      nameInput.current?.focus()
      return
    }
    setSaved(false)
    setOpen(true)
  }

  function close() {
    setOpen(false)
    setSourceName(null)
    setName('')
    setItems([])
    setShowPlanError(false)
    setExerciseId('')
    setExerciseQuery('')
    setError('')
    trigger.current?.focus()
  }

  function copyToDraft(row: SavedRoutine) {
    if (open || editing !== null || busy.current || pending) return
    const draft: DraftItem[] = []
    for (const item of row.items) {
      const exercise = byId.get(item.exercise_id)
      if (!exercise) return
      draft.push({key: draft.length + 1, exercise, count: item.planned_count?.toString() ?? ''})
    }
    nextId.current = draft.length
    setSourceName(row.name)
    setName('')
    setItems(draft)
    setExerciseId('')
    setExerciseQuery('')
    setSaved(false)
    setEditSaved(null)
    setError('')
    setOpen(true)
  }

  function add() {
    if (!selected || locked || items.length >= maxItems) return
    const key = ++nextId.current
    setItems(rows => [...rows, {key, exercise: selected, count: ''}])
    setExerciseId('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return
    let input = pending
    if (!input) {
      const title = name.trim()
      if (!title || [...title].length > 120) {
        setError('Введите название комплекса от 1 до 120 символов.')
        nameInput.current?.focus()
        return
      }
      if (!items.length || items.length > maxItems) {
        setError('Добавьте от 1 до 100 упражнений.')
        return
      }
      if (firstInvalidPlan) {
        setError('')
        setShowPlanError(true)
        event.currentTarget.querySelector<HTMLInputElement>(`[data-draft-plan="${firstInvalidPlan.key}"]`)?.focus()
        return
      }
      input = {
        operation_id: crypto.randomUUID(), name: title,
        items: items.map(row => ({exercise_id: row.exercise.id, planned_count: row.count === '' ? null : +row.count})),
      }
    }

    busy.current = true
    setShowPlanError(false)
    setSaving(true)
    setError('')
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const response = await privateFetch(path, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
        body: JSON.stringify(input),
      })
      if (response.ok) {
        const receipt = await response.json()
        if (receipt?.operation_id !== input.operation_id || receipt.action !== 'create_routine'
          || typeof receipt.result_id !== 'string' || !receipt.result_id) throw new Error()
        setPending(null)
        setSaved(true)
        setReload(current => current + 1)
        close()
      } else if (response.status === 409 || (!pending && [400, 403, 404, 422].includes(response.status))) {
        setPending(null)
        setError('Комплекс не сохранён. Проверьте состав и попробуйте ещё раз.')
      } else {
        throw new Error()
      }
    } catch {
      const uncertain = sent || pending !== null
      if (uncertain) setPending(input)
      setError(uncertain ? 'Не удалось подтвердить сохранение. Повторите тот же запрос.'
        : 'Не удалось подключиться. Попробуйте ещё раз.')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return <><section className="routine-catalog" aria-labelledby={routineCatalogHeadingId}>
    <h4 id={routineCatalogHeadingId} ref={heading} tabIndex={-1}>Комплексы упражнений</h4>
    <button ref={trigger} type="button" className="secondary" aria-expanded={open} aria-controls="routine-create"
      disabled={editing !== null} onClick={() => {
        if (!open) openDraft()
        else if (!busy.current && !pending) close()
      }}>Создать комплекс</button>
    <button type="button" className="secondary" onClick={onOpenExerciseCatalog}>К каталогу упражнений</button>
    {saved && <p role="status">Комплекс сохранён.</p>}
    {editSaved && <p role="status">{editSaved}</p>}
    <form id="routine-create" ref={draftForm} aria-label="Новый комплекс" hidden={!open} onSubmit={submit}>
      <p className="muted">Чтобы скопировать другой состав, сначала сохраните или закройте этот черновик.</p>
      {sourceName !== null && <p id="routine-copy-source">Состав скопирован из: <strong>{sourceName}</strong></p>}
      <label htmlFor="routine-name">Название комплекса</label>
      <input id="routine-name" ref={nameInput} value={name} disabled={locked}
        aria-describedby={sourceName === null ? undefined : 'routine-copy-source'} onChange={event => setName(event.currentTarget.value)} />
      {!!exercises?.length && <>
        <label htmlFor="routine-exercise-search">Поиск упражнения в черновике</label>
        <input id="routine-exercise-search" type="search" autoComplete="off" ref={exerciseSearch}
          value={exerciseQuery} disabled={draftPickerLocked}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault()
          }}
          onChange={event => {
            const query = event.currentTarget.value
            if (selected && !searchKey(selected.name).includes(searchKey(query))) setExerciseId('')
            setExerciseQuery(query)
          }} />
        {exerciseQuery !== '' && <button type="button" className="secondary" disabled={draftPickerLocked}
          onClick={() => {
            setExerciseQuery('')
            exerciseSearch.current?.focus()
          }}>Очистить поиск в черновике</button>}
        {exerciseTerm && exerciseOptions.length === 0 && <p role="status">Упражнения по запросу не найдены.</p>}
      </>}
      <label htmlFor="routine-exercise">Упражнение из каталога</label>
      <select id="routine-exercise" aria-describedby={selected ? 'routine-exercise-measure' : undefined}
        value={selected?.id ?? ''} disabled={draftPickerLocked || exerciseOptions.length === 0}
        onChange={event => setExerciseId(event.currentTarget.value)}>
        <option value="">Выберите упражнение</option>
        {exerciseOptions.map(row => {
          const count = draftExerciseCounts.get(row.id)
          const badge = count ? ` · В черновике: ${count}` : ''
          const measure = mixedExerciseNames.has(searchKey(row.name))
            ? draftExerciseMeasure[row.kind] : unit(row.kind) ?? 'отметка'
          return <option key={row.id} value={row.id}>{`${row.name} (${measure})${badge}`}</option>
        })}
      </select>
      {selected && <p id="routine-exercise-measure" className="muted hint">
        Способ учёта: {draftExerciseMeasure[selected.kind]}.
      </p>}
      {exercises?.length === 0 && <>
        <p>Сначала добавьте упражнение в каталог.</p>
        <button type="button" className="secondary" aria-controls="exercise-create-form"
          aria-expanded={exerciseFormOpen} disabled={draftPickerLocked || exerciseFormLocked}
          onClick={onOpenExerciseForm}>Создать первое упражнение</button>
      </>}
      {exercises === null && <p>Упражнения пока недоступны. После загрузки каталога можно продолжить.</p>}
      <button type="button" className="secondary" disabled={locked || !selected || items.length >= maxItems}
        onClick={add}>Добавить в комплекс</button>
      <p role="status" className="muted">Позиций в черновике: {items.length}</p>
      {showEmptyPlanHint && <p id="routine-empty-plan-hint" className="muted hint">
        Плановые значения можно оставить пустыми и сохранить комплекс.
      </p>}
      {items.length > 0 && <ol aria-label="Состав нового комплекса">{items.map((item, index) => {
        const label = unit(item.exercise.kind)
        const invalid = showPlanError && firstInvalidPlan?.key === item.key
        const planErrorId = `routine-draft-plan-error-${item.key}`
        return <li key={item.key}><strong>{byId.get(item.exercise.id)?.name ?? item.exercise.name}</strong>
          {!label && <p className="muted hint">Отметка без числа</p>}
          {label && <label>План {index + 1} ({label === 'сек' ? 'секунды' : 'повторения'}, необязательно)
            <input inputMode="numeric" value={item.count} disabled={locked} data-draft-plan={item.key}
              aria-invalid={invalid || undefined} aria-describedby={invalid ? planErrorId : showEmptyPlanHint ? 'routine-empty-plan-hint' : undefined} onChange={event => {
              const count = event.currentTarget.value
              setItems(rows => rows.map(row => row.key === item.key ? {...row, count} : row))
            }} />
          </label>}
          {invalid && label && <p id={planErrorId} className="error" role="alert">
            Позиция {index + 1}: укажите целое число {label === 'сек' ? 'секунд' : 'повторений'} от 1 до {maxPlan.toLocaleString('ru-RU')} или оставьте поле пустым.
          </p>}
          {items.length > 1 && <div className="habit-mark-actions">
            <button type="button" className="secondary" disabled={locked || index === 0}
              data-draft-move={`${item.key}:-1`}
              aria-label={`Поднять упражнение ${index + 1} в черновике`}
              onClick={() => moveDraft(item.key, -1)}>Выше</button>
            <button type="button" className="secondary" disabled={locked || index === items.length - 1}
              data-draft-move={`${item.key}:1`}
              aria-label={`Опустить упражнение ${index + 1} в черновике`}
              onClick={() => moveDraft(item.key, 1)}>Ниже</button>
          </div>}
          <button type="button" className="secondary" disabled={locked}
            aria-label={`Убрать упражнение ${index + 1} из комплекса`}
            onClick={() => setItems(rows => rows.filter(row => row.key !== item.key))}>Убрать</button>
        </li>
      })}</ol>}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" disabled={saving}>{saving ? 'Сохраняем…' : pending
        ? 'Повторить сохранение комплекса' : 'Сохранить комплекс'}</button>
      <button type="button" className="secondary" disabled={locked} onClick={close}>Отменить создание комплекса</button>
    </form>
    {state.state === 'loading' && <p role="status">Загружаем комплексы…</p>}
    {state.state === 'error' && <>
      <p role="alert" className="error">Не удалось загрузить комплексы.</p>
      <button type="button" className="secondary" onClick={() => {
        heading.current?.focus()
        setReload(current => current + 1)
      }}>Повторить загрузку комплексов</button>
    </>}
    {state.state === 'ready' && (state.rows.length === 0 ? <>
      <p>Комплексов пока нет.</p>
      <button type="button" className="secondary" aria-controls="routine-create"
        disabled={locked || editing !== null} onClick={openDraft}>К форме комплекса</button>
    </>
      : <>
        <label className="routine-search" htmlFor="routine-catalog-search">Поиск комплексов по названию</label>
        <input id="routine-catalog-search" type="search" ref={search} value={query} autoComplete="off"
          onChange={event => setQuery(event.currentTarget.value)} />
        {searchTerm && matchCount !== null && <div role="status" className="muted">
          <p>Совпадений: {matchCount.toLocaleString('ru-RU')} из {state.rows.length.toLocaleString('ru-RU')}.</p>
          {noneMatch && <p id="routine-search-no-match">Комплексы не найдены.</p>}
        </div>}
        {query !== '' && <button type="button" className="secondary"
          aria-describedby={noneMatch ? 'routine-search-no-match' : undefined} onClick={() => {
            setQuery('')
            search.current?.focus()
          }}>Очистить поиск комплексов</button>}
        {hasPinnedOutside && <p className="muted">Комплекс с незавершённой правкой или записью остаётся видимым.</p>}
        <ul aria-label="Сохранённые комплексы" hidden={noneMatch && !hasPinnedOutside}>
        {state.rows.map(row => <li key={row.id} hidden={!matches(row.name) && !pinned(row.id)}>
        <RoutineDetails name={row.name} exerciseCount={row.items.length} routineId={row.id} day={day} routineHabits={routineHabits}
          historyVariant={historyVariants.get(row.id)}
          dayNavigation={{ locked: dayNavigation.locked || completionEdits.size > 0, select: dayNavigation.select }} refreshVersion={refreshVersion}
          csrfToken={csrfToken} onCompletionChanged={onCompletionChanged} onEditActivity={completionEditChanged} onOpenChange={routineOpenChanged}
          hiddenAfterCompletionEdit={!matches(row.name) && editing?.id !== row.id} onFocusSearch={focusSearch}>
          <p className="muted">Текущий состав комплекса</p>
          <ol aria-label="Текущий состав комплекса">{row.items.map((item, i) =>
            <li key={i}>{itemText(item, byId)}</li>)}</ol>
          <button type="button" className="secondary"
            disabled={open || editing !== null || locked || row.items.some(item => !byId.has(item.exercise_id))}
            onClick={() => copyToDraft(row)}>Скопировать состав в новый комплекс</button>
          <RoutineNameEditor row={row} csrfToken={csrfToken} active={editing?.id === row.id && editing.mode === 'name'}
            visible={matches(row.name) || pinned(row.id)} onFocusSearch={focusSearch}
            unavailable={open || (editing !== null && !(editing.id === row.id && editing.mode === 'name'))}
            onStart={() => { setEditSaved(null); setSaved(false); setEditing({id: row.id, mode: 'name'}) }}
            onRefresh={updateRow}
            onClose={refresh => {
              setEditing(null)
              if (refresh) { heading.current?.focus(); setReload(current => current + 1) }
            }}
            onSaved={(next, superseded) => {
              updateRow(next)
              setEditSaved(superseded ? 'Показано актуальное название из более поздней правки.' : 'Название комплекса сохранено.')
              setEditing(null)
            }} />
          {(['order', 'plan', 'append', 'remove'] as const).map(mode => {
            if (mode === 'plan' && !row.items.some(item => {
              const exercise = byId.get(item.exercise_id)
              return exercise && unit(exercise.kind) !== null
            }) && !(editing?.id === row.id && editing.mode === mode)) return null
            const active = editing?.id === row.id && editing.mode === mode
            return <RoutineItemsEditor key={mode} mode={mode} row={row} byId={byId} catalogUnavailable={exercises === null} csrfToken={csrfToken}
              active={active} unavailable={open || (editing !== null && !active)}
              waitingForPlan={mode === 'append' && editing?.mode === 'plan'}
              onStart={() => { setEditSaved(null); setSaved(false); setEditing({id: row.id, mode}) }}
              onClose={refresh => {
                setEditing(null)
                if (refresh) { heading.current?.focus(); setReload(current => current + 1) }
                else if (!matches(row.name) && !completionEdits.has(row.id)) search.current?.focus()
              }}
              onSaved={(items, revision, replayed) => {
                if (replayed) {
                  heading.current?.focus()
                  setReload(current => current + 1)
                } else {
                  if (!matches(row.name) && !completionEdits.has(row.id)) search.current?.focus()
                  updateRow({...row, items, revision})
                }
                setEditSaved(itemEdits[mode].saved)
                setEditing(null)
              }} />
          })}
        </RoutineDetails>
      </li>)}</ul></>)}
  </section>
  {routineShortcutHost && state.state === 'ready' && state.rows.length > 0 &&
    createPortal(<RoutineSummaryShortcut rows={state.rows} variants={historyVariants} onOpen={id => {
      const row = state.rows.find(item => item.id === id)
      if (!row) return
      if (!matches(row.name) && !pinned(id)) setQuery('')
      setShortcut(id)
    }} />, routineShortcutHost)}
  </>
}

function RoutineSummaryShortcut({rows, variants, onOpen}: {
  rows: readonly SavedRoutine[]; variants: ReadonlyMap<string, string>; onOpen: (id: string) => void
}) {
  const [selected, setSelected] = useState('')
  const id = rows.some(row => row.id === selected) ? selected : ''
  return <form className="routine-summary-shortcut" onSubmit={event => {
    event.preventDefault()
    if (id) onOpen(id)
  }}>
    <label htmlFor="routine-summary-shortcut">Комплекс в каталоге</label>
    <select id="routine-summary-shortcut" value={id} onChange={event => setSelected(event.currentTarget.value)}>
      <option value="">Выберите комплекс</option>
      {rows.map(row => {
        const variant = variants.get(row.id)
        return <option key={row.id} value={row.id}>{variant ? `${row.name} · ${variant}` : row.name}</option>
      })}
    </select>
    <button type="submit" className="secondary" disabled={!id}>Открыть выбранный комплекс</button>
  </form>
}

function describeRoutineVariants(rows: readonly SavedRoutine[], byId: ReadonlyMap<string, Exercise>) {
  const groups = new Map<string, SavedRoutine[]>()
  for (const row of rows) {
    const key = searchKey(row.name)
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  const variants = new Map<string, string>()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const [first, ...others] = group
    const length = group.reduce((max, row) => Math.max(max, row.items.length), 0)
    let position = 0
    while (position < length && others.every(row =>
      row.items[position]?.exercise_id === first.items[position]?.exercise_id
        && row.items[position]?.planned_count === first.items[position]?.planned_count)) position++
    group.forEach((row, index) => {
      const item = row.items[position]
      const detail = item ? `позиция ${position + 1}: ${itemText(item, byId)}`
        : position < length ? `нет позиции ${position + 1}` : ''
      variants.set(row.id, `Вариант ${index + 1}${detail ? ` · ${detail}` : ''}`)
    })
  }
  return variants
}

function itemText(item: RoutineItem, byId: ReadonlyMap<string, Exercise>) {
  const exercise = byId.get(item.exercise_id)
  const label = exercise ? unit(exercise.kind) : null
  return (exercise?.name ?? 'Упражнение из каталога')
    + (item.planned_count !== null && label ? ` · ${item.planned_count} ${label}` : '')
}

function RoutineNameEditor({row, active, visible, unavailable, csrfToken, onStart, onClose, onRefresh, onSaved, onFocusSearch}: {
  row: SavedRoutine
  active: boolean
  visible: boolean
  unavailable: boolean
  csrfToken: () => Promise<string>
  onFocusSearch: () => void
  onStart: () => void
  onClose: (refresh: boolean) => void
  onRefresh: (next: SavedRoutine) => void
  onSaved: (next: SavedRoutine, superseded: boolean) => void
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const id = `routine-name-${row.id}`
  const cardHasFocus = useCallback(() => {
    const focused = document.activeElement
    // Disabling a pending submit control may already have moved focus to body.
    return focused === document.body || Boolean(trigger.current?.closest('li')?.contains(focused))
  }, [])
  useLayoutEffect(() => {
    if (active || !restoreFocus.current) return
    restoreFocus.current = false
    if (!cardHasFocus()) return
    if (visible) trigger.current?.focus()
    else onFocusSearch()
  }, [active, visible, cardHasFocus, onFocusSearch])
  return <>
    <button ref={trigger} type="button" className="secondary" disabled={unavailable}
      aria-expanded={active} aria-controls={active ? id : undefined}
      aria-disabled={active || undefined} onClick={() => { if (!active) onStart() }}>Переименовать комплекс</button>
    {active && <RoutineNameDraft id={id} row={row} csrfToken={csrfToken} onRefresh={onRefresh}
      onClose={refresh => { restoreFocus.current = !refresh && cardHasFocus(); onClose(refresh) }}
      onSaved={(next, superseded) => { restoreFocus.current = cardHasFocus(); onSaved(next, superseded) }} />}
  </>
}

function RoutineNameDraft({id, row, csrfToken, onRefresh, onClose, onSaved}: {
  id: string
  row: SavedRoutine
  csrfToken: () => Promise<string>
  onRefresh: (next: SavedRoutine) => void
  onClose: (refresh: boolean) => void
  onSaved: (next: SavedRoutine, superseded: boolean) => void
}) {
  const [name, setName] = useState(row.name)
  const [pending, setPending] = useState<NameWrite | null>(null)
  const [working, setWorking] = useState(false)
  const [stale, setStale] = useState(false)
  const [error, setError] = useState('')
  const [rebased, setRebased] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  const focusOnRefresh = useRef(false)
  const changed = name.trim() !== row.name

  useLayoutEffect(() => { inputRef.current?.focus() }, [])
  useLayoutEffect(() => {
    if (!working && focusOnRefresh.current) {
      inputRef.current?.focus()
      focusOnRefresh.current = false
    }
  }, [working])

  async function latest(minRevision: number): Promise<SavedRoutine> {
    const response = await privateFetch(path)
    if (!response.ok) throw new Error()
    const rows: unknown = await response.json()
    if (!Array.isArray(rows) || !rows.every(isSavedRoutine)) throw new Error()
    const current = rows.find(item => item.id === row.id)
    if (!current || current.revision < minRevision) throw new Error()
    return current
  }

  async function refresh() {
    if (busy.current || !stale) return
    busy.current = true
    setWorking(true)
    try {
      onRefresh(await latest(row.revision))
      setStale(false)
      setRebased(true)
      setError('')
      focusOnRefresh.current = true
    } catch {
      setError('Не удалось загрузить актуальный комплекс. Черновик сохранён.')
    } finally {
      busy.current = false
      setWorking(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current || stale || (!pending && !changed)) return
    const title = name.trim()
    if (!pending && (!title || [...title].length > 120)) {
      setError('Введите название комплекса от 1 до 120 символов.')
      inputRef.current?.focus()
      return
    }
    const input = pending ?? {operation_id: crypto.randomUUID(), expected_revision: row.revision, name: title}
    busy.current = true
    setWorking(true)
    setError('')
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const response = await privateFetch(`${path}/${encodeURIComponent(row.id)}/name`, {
        method: 'PUT',
        headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
        body: JSON.stringify(input),
      })
      if (response.ok) {
        const receipt = await response.json()
        if (receipt?.operation_id !== input.operation_id || receipt.action !== 'rename_routine'
          || receipt.result_id !== row.id || receipt.revision !== input.expected_revision + 1
          || typeof receipt.replayed !== 'boolean') throw new Error()
        const current = receipt.replayed
          ? await latest(receipt.revision) : {...row, name: input.name, revision: receipt.revision}
        onSaved(current, current.name !== input.name)
      } else if (response.status === 409) {
        setPending(null)
        setRebased(false)
        setStale(true)
        setError('Комплекс изменился. Обновите данные перед сохранением. Черновик сохранён.')
      } else if (!pending && [400, 403, 404, 422].includes(response.status)) {
        setError('Название не сохранено. Проверьте его и попробуйте ещё раз.')
      } else {
        throw new Error()
      }
    } catch {
      if (sent || pending) {
        setPending(input)
        setError('Не удалось подтвердить сохранение. Повторите тот же запрос.')
      } else {
        setError('Не удалось подключиться. Попробуйте ещё раз.')
      }
    } finally {
      busy.current = false
      setWorking(false)
    }
  }

  return <form id={id} aria-label="Переименование комплекса" onSubmit={submit}>
    {rebased && <p role="status">Актуальное название: <strong>{row.name}</strong>. Проверьте черновик перед сохранением.</p>}
    <label htmlFor={`${id}-input`}>Новое название комплекса</label>
    <input id={`${id}-input`} ref={inputRef} value={name} disabled={working || pending !== null}
      onChange={event => { setName(event.currentTarget.value); if (!stale) setError('') }} />
    {error && <p className="error" role="alert">{error}</p>}
    {stale && <button type="button" className="secondary" disabled={working} onClick={() => void refresh()}>
      {working ? 'Обновляем комплекс…' : 'Обновить данные комплекса'}</button>}
    <button type="submit" disabled={working || stale || (!pending && !changed)}>
      {working && !stale ? 'Сохраняем…' : pending ? 'Повторить переименование' : 'Сохранить название комплекса'}</button>
    <button type="button" className="secondary" disabled={working || pending !== null}
      onClick={() => { if (!busy.current && !pending) onClose(stale) }}>Отменить переименование</button>
  </form>
}

function RoutineItemsEditor({mode, row, byId, catalogUnavailable, active, unavailable, waitingForPlan, csrfToken, onStart, onClose, onSaved}: {
  mode: ItemsEditMode
  row: SavedRoutine
  byId: ReadonlyMap<string, Exercise>
  catalogUnavailable: boolean
  active: boolean
  unavailable: boolean
  waitingForPlan: boolean
  csrfToken: () => Promise<string>
  onStart: () => void
  onClose: (refresh: boolean) => void
  onSaved: (items: RoutineItem[], revision: number, replayed: boolean) => void
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    if (!active && restoreFocus.current) {
      trigger.current?.focus()
      restoreFocus.current = false
    }
  }, [active])
  const planHintId = waitingForPlan ? `routine-append-plan-hint-${row.id}` : undefined
  return <>
    <button ref={trigger} type="button" className="secondary" disabled={unavailable}
      aria-expanded={active} aria-controls={active ? `routine-${mode}-${row.id}` : undefined}
      aria-describedby={planHintId}
      aria-disabled={active || undefined} onClick={() => { if (!active) onStart() }}>{itemEdits[mode].trigger}</button>
    {planHintId && <p id={planHintId} className="muted">Чтобы добавить упражнение, сначала завершите правку плана.</p>}
    {active && <RoutineItemsDraft mode={mode} row={row} byId={byId} catalogUnavailable={catalogUnavailable} csrfToken={csrfToken}
      onClose={refresh => { restoreFocus.current = !refresh; onClose(refresh) }}
      onSaved={(items, revision, replayed) => { restoreFocus.current = !replayed; onSaved(items, revision, replayed) }} />}
  </>
}

function RoutineItemsDraft({mode, row, byId, catalogUnavailable, csrfToken, onClose, onSaved}: {
  mode: ItemsEditMode
  row: SavedRoutine
  byId: ReadonlyMap<string, Exercise>
  catalogUnavailable: boolean
  csrfToken: () => Promise<string>
  onClose: (refresh: boolean) => void
  onSaved: (items: RoutineItem[], revision: number, replayed: boolean) => void
}) {
  const [order, setOrder] = useState(() => row.items.map((_, index) => index))
  const [plans, setPlans] = useState(() => row.items.map(item => item.planned_count?.toString() ?? ''))
  const [planUnits] = useState(() => row.items.map(item => {
    const exercise = byId.get(item.exercise_id)
    return mode === 'plan' && exercise ? unit(exercise.kind) : null
  }))
  const [exerciseId, setExerciseId] = useState('')
  const [count, setCount] = useState('')
  const [removePosition, setRemovePosition] = useState<number | null>(null)
  const [pending, setPending] = useState<ItemsWrite | null>(null)
  const [saving, setSaving] = useState(false)
  const [stale, setStale] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const formHeading = useRef<HTMLHeadingElement>(null)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const nextFocus = useRef<string | null>(null)
  const locked = saving || pending !== null || stale
  const labels = itemEdits[mode]
  const atLimit = row.items.length >= maxItems
  const selected = mode === 'append' && !atLimit ? byId.get(exerciseId) : undefined
  const appendUnit = selected ? unit(selected.kind) : null
  const appendInvalid = appendUnit !== null && invalidPlan(count)
  const canRemove = row.items.length > 1
  const removing = mode === 'remove' && canRemove && removePosition !== null
    && removePosition >= 0 && removePosition < row.items.length
  const removalPreview = removing && !stale
    ? `Позиция №${removePosition + 1}. Позиций после удаления: ${pending?.items.length ?? row.items.length - 1}.`
    : undefined
  const badPlan = plans.findIndex((count, i) => planUnits[i] !== null && invalidPlan(count))
  const nextItems = order.map(key => planUnits[key] === null ? row.items[key] : {
    exercise_id: row.items[key].exercise_id, planned_count: plans[key] === '' ? null : +plans[key],
  })
  const changed = mode === 'append' ? selected !== undefined
    : mode === 'remove' ? removing
    : badPlan !== -1 || nextItems.some((item, index) => item.exercise_id !== row.items[index].exercise_id
      || item.planned_count !== row.items[index].planned_count)

  useLayoutEffect(() => { formHeading.current?.focus() }, [])
  useLayoutEffect(() => {
    if (nextFocus.current !== null) {
      buttons.current.get(nextFocus.current)?.focus()
      nextFocus.current = null
    }
  }, [order])

  function move(index: number, step: -1 | 1) {
    const target = index + step
    if (locked || target < 0 || target >= order.length) return
    const next = [...order]
    const key = order[index]
    next[index] = next[target]
    next[target] = key
    const edge = target + step < 0 || target + step >= order.length
    nextFocus.current = `${key}:${edge ? -step : step}`
    setOrder(next)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current || stale || (!pending && !changed)) return
    if (!pending && (badPlan !== -1 || appendInvalid)) {
      setError('Укажите целое число от 1 до 1 000 000 или оставьте поле пустым.')
      event.currentTarget.querySelector<HTMLInputElement>(`[data-plan-position="${mode === 'append' ? row.items.length : badPlan}"]`)?.focus()
      return
    }
    const input: ItemsWrite = pending ?? {
      operation_id: crypto.randomUUID(), expected_revision: row.revision,
      items: selected ? [...row.items, {
        exercise_id: selected.id, planned_count: appendUnit !== null && count !== '' ? +count : null,
      }] : removing ? row.items.filter((_, position) => position !== removePosition) : nextItems,
    }
    busy.current = true
    setSaving(true)
    setError('')
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const response = await privateFetch(`${path}/${encodeURIComponent(row.id)}/items`, {
        method: 'PUT',
        headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
        body: JSON.stringify(input),
      })
      if (response.ok) {
        const receipt = await response.json()
        if (receipt?.operation_id !== input.operation_id || receipt.action !== 'update_routine_items'
          || receipt.result_id !== row.id || receipt.revision !== input.expected_revision + 1
          || typeof receipt.replayed !== 'boolean') throw new Error()
        onSaved(input.items, receipt.revision, receipt.replayed)
      } else if (response.status === 409) {
        setPending(null)
        setStale(true)
        setError(`${labels.stale} Обновите список комплексов перед новой правкой.`)
      } else if (!pending && [400, 403, 404, 422].includes(response.status)) {
        setError(labels.rejected)
      } else {
        throw new Error()
      }
    } catch {
      if (sent || pending) {
        setPending(input)
        setError('Не удалось подтвердить сохранение. Повторите тот же запрос.')
      } else {
        setError('Не удалось подключиться. Попробуйте ещё раз.')
      }
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const id = `routine-${mode}-${row.id}`
  return <form id={id} aria-labelledby={`${id}-heading`} onSubmit={submit}>
    <h5 id={`${id}-heading`} ref={formHeading} tabIndex={-1}>{labels.title}</h5>
    {mode === 'append' ? <>
      {atLimit ? <p>В комплексе уже 100 упражнений. Добавить ещё нельзя.</p> : <>
        <p>Упражнение будет добавлено в конец комплекса.</p>
        <label htmlFor={`${id}-exercise`}>Упражнение из каталога</label>
        <select id={`${id}-exercise`} value={selected?.id ?? ''} disabled={locked || byId.size === 0}
          onChange={event => {
            setExerciseId(event.currentTarget.value)
            setCount('')
            setError('')
          }}>
          <option value="">Выберите упражнение</option>
          {[...byId.values()].map(exercise => <option key={exercise.id} value={exercise.id}>
            {exercise.name} ({unit(exercise.kind) ?? 'отметка'})
          </option>)}
        </select>
        {byId.size === 0 && <p>{catalogUnavailable ? 'Каталог упражнений пока недоступен.'
          : 'Сначала добавьте упражнение в каталог.'}</p>}
        {appendUnit && <label>План {row.items.length + 1} ({appendUnit}, необязательно)
          <input data-plan-position={row.items.length} inputMode="numeric" value={count} disabled={locked}
            onChange={event => setCount(event.currentTarget.value)} />
        </label>}
      </>}
    </> : mode === 'remove' ? <>
      {canRemove ? <>
        <p>Позиция будет убрана только из текущего состава. Прошлые выполнения не изменятся.</p>
        <label htmlFor={`${id}-position`}>Позиция для удаления</label>
        <select id={`${id}-position`} value={removePosition ?? ''} disabled={locked}
          onChange={event => {
            const value = event.currentTarget.value
            setRemovePosition(value === '' ? null : Number(value))
            setError('')
          }}>
          <option value="">Выберите позицию</option>
          {row.items.map((item, index) => <option key={index} value={index}>
            {index + 1}. {itemText(item, byId)}
          </option>)}
        </select>
        <div id={`${id}-preview`} role="status">{removalPreview}</div>
      </> : <p>В комплексе должно остаться хотя бы одно упражнение.</p>}
    </> : <ol aria-label={mode === 'order' ? 'Черновик порядка' : 'Черновик плана'}>{order.map((key, index) => <li key={key}>
      <strong>{mode === 'plan' && planUnits[key] !== null
        ? (byId.get(row.items[key].exercise_id)?.name ?? 'Упражнение из каталога')
        : itemText(row.items[key], byId)}</strong>
      {planUnits[key] !== null && <label>План {index + 1} ({planUnits[key]}, необязательно)
        <input data-plan-position={key} inputMode="numeric" value={plans[key]} disabled={locked} onChange={event => {
          const value = event.currentTarget.value
          setPlans(current => current.map((plan, i) => i === key ? value : plan))
        }} />
      </label>}
      {mode === 'order' && <div className="routine-order-actions">
        {([-1, 1] as const).map(step => {
          const direction = step < 0 ? 'вверх' : 'вниз'
          const refKey = `${key}:${step}`
          return <button key={step} ref={element => {
            if (element) buttons.current.set(refKey, element)
            else buttons.current.delete(refKey)
          }} type="button" className="secondary" disabled={locked || index + step < 0 || index + step >= order.length}
            aria-label={`Переместить упражнение ${index + 1} ${direction}`}
            onClick={() => move(index, step)}>{step < 0 ? 'Вверх' : 'Вниз'}</button>
        })}
      </div>}
    </li>)}</ol>}
    {error && <p role="alert" className="error">{error}</p>}
    <button type="submit" aria-describedby={removalPreview ? `${id}-preview` : undefined}
      disabled={saving || stale || (!pending && !changed)}>{saving ? 'Сохраняем…' : pending
      ? labels.retry : labels.save}</button>
    <button type="button" className="secondary" disabled={saving || pending !== null}
      onClick={() => onClose(stale)}>{stale ? 'Закрыть черновик и обновить список'
        : labels.cancel}</button>
  </form>
}
