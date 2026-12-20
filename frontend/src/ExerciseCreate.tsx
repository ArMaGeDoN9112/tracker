import { useEffect, useRef, useState, type FormEvent } from 'react'
import { privateFetch } from './access'
import { RoutineCreate } from './RoutineCreate'
import type { RoutineDayNavigation, RoutineHabits } from './RoutineDetails'

const kinds = [
  ['repetitions', 'Повторения'],
  ['time', 'Время'],
  ['check', 'Отметка'],
] as const

type ExerciseKind = typeof kinds[number][0]
type ExerciseCard = { id: string; name: string; kind: ExerciseKind; revision: number }
type ExerciseWrite = Pick<ExerciseCard, 'name' | 'kind'> & { operation_id: string }
type RenameWrite = { operation_id: string; expected_revision: number; name: string }
type CatalogState = { state: 'loading' | 'error' } | { state: 'ready'; rows: ExerciseCard[] }

const searchKey = (text: string) => text.normalize('NFC').trim().toLowerCase()

function exerciseLabel(kind: unknown) {
  return kinds.find(([value]) => value === kind)?.[1]
}

function isExerciseCard(row: unknown): row is ExerciseCard {
  return typeof row === 'object' && row !== null
    && 'id' in row && typeof row.id === 'string' && row.id !== ''
    && 'name' in row && typeof row.name === 'string'
    && 'kind' in row && exerciseLabel(row.kind) !== undefined
    && 'revision' in row && typeof row.revision === 'number'
    && Number.isSafeInteger(row.revision) && row.revision >= 1
}

type ActivityDay = {
  routineShortcutHost: HTMLDivElement | null
  routineHabits: RoutineHabits
  dayNavigation: RoutineDayNavigation
  day: string
  refreshVersion: number
  csrfToken: () => Promise<string>
  onCompletionChanged: (refreshHabits: boolean) => void
}

function ExerciseCatalog({ version, day, refreshVersion, csrfToken, onCompletionChanged, routineHabits, dayNavigation, onOpenExerciseForm, formOpen, formLocked, routineShortcutHost }: ActivityDay & {
  version: number
  onOpenExerciseForm: () => void
  formOpen: boolean
  formLocked: boolean
}) {
  const [state, setState] = useState<CatalogState>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [hasOpenRoutine, setHasOpenRoutine] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  const [editing, setEditing] = useState<ExerciseCard | null>(null)
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState<RenameWrite | null>(null)
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const key = searchKey(query)
  const visibleRows = state.state === 'ready'
    ? (key ? state.rows.filter(row => searchKey(row.name).includes(key)) : state.rows)
    : []
  const latest = conflict && state.state === 'ready'
    ? state.rows.find(row => row.id === editing?.id) : undefined

  useEffect(() => {
    if (editing) field.current?.focus()
  }, [editing])

  function refresh() {
    setState({ state: 'loading' })
    setAttempt(n => n + 1)
  }

  function closeEditor() {
    setEditing(null)
    setDraft('')
    setConflict(false)
    setError('')
    heading.current?.focus()
  }

  async function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editing || conflict || busy.current) return
    const name = draft.trim()
    if (!pending && (!name || [...name].length > 120)) {
      setError('Введите название от 1 до 120 символов.')
      field.current?.focus()
      return
    }
    const input = pending ?? { operation_id: crypto.randomUUID(), expected_revision: editing.revision, name }
    busy.current = true
    setSaving(true)
    setError('')
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const response = await privateFetch(`/api/activity/exercises/${encodeURIComponent(editing.id)}/name`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(input),
      })
      if (response.ok) {
        const receipt = await response.json()
        if (receipt?.operation_id !== input.operation_id || receipt.action !== 'rename_exercise'
          || receipt.result_id !== editing.id) throw new Error()
        setPending(null)
        setSaved(true)
        closeEditor()
        refresh()
      } else if (response.status === 409) {
        setPending(null)
        setConflict(true)
        setError('Не удалось сохранить название. Сверьте его с текущим названием в каталоге.')
        refresh()
      } else if (!pending && [400, 403, 404, 422].includes(response.status)) {
        setError(response.status === 404 ? 'Упражнение или редактирование уже недоступно.'
          : 'Название не сохранено. Проверьте данные и попробуйте ещё раз.')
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

  useEffect(() => {
    const controller = new AbortController()
    setState({ state: 'loading' })
    async function load() {
      try {
        const response = await privateFetch('/api/activity/exercises', { signal: controller.signal })
        if (!response.ok) throw new Error()
        const rows: unknown = await response.json()
        if (!Array.isArray(rows) || !rows.every(isExerciseCard)) throw new Error()
        if (!controller.signal.aborted) setState({ state: 'ready', rows })
      } catch {
        if (!controller.signal.aborted) setState({ state: 'error' })
      }
    }
    void load()
    return () => controller.abort()
  }, [attempt, version])

  return <><section className="exercise-catalog" aria-labelledby="exercise-catalog-heading">
    <h4 id="exercise-catalog-heading" tabIndex={-1} ref={heading}>Каталог упражнений</h4>
    {state.state === 'loading' && <p role="status">Загружаем упражнения…</p>}
    {state.state === 'error' && <>
      <p role="alert" className="error">Не удалось загрузить каталог упражнений.</p>
      <button type="button" className="secondary" onClick={() => {
        heading.current?.focus()
        refresh()
      }}>Повторить загрузку упражнений</button>
    </>}
    {saved && <p role="status">Название упражнения изменено.</p>}
    {editing && <form onSubmit={rename} aria-label="Переименование упражнения">
      <label htmlFor="exercise-rename">Новое название</label>
      <input id="exercise-rename" ref={field} value={draft} disabled={saving || pending !== null}
        onChange={event => setDraft(event.currentTarget.value)} />
      {error && <p role="alert" className="error">{error}</p>}
      {latest && <>
        <p>Текущее название: <strong>{latest.name}</strong></p>
        <button type="button" className="secondary" onClick={() => {
          setEditing(latest)
          setConflict(false)
          setError('')
          field.current?.focus()
        }}>Продолжить с текущей версией</button>
      </>}
      {conflict && state.state === 'ready' && !latest && <p>Упражнение больше не найдено в каталоге.</p>}
      <button type="submit" disabled={saving || conflict}>{saving ? 'Сохраняем…' : pending
        ? 'Повторить переименование' : 'Сохранить название'}</button>
      <button type="button" className="secondary" disabled={saving || pending !== null}
        onClick={closeEditor}>Отменить переименование</button>
    </form>}
    {state.state === 'ready' && (state.rows.length === 0
      ? <>
        <p className="muted" role="status">Упражнений пока нет.</p>
        <button type="button" className="secondary" aria-controls="exercise-create-form"
          aria-expanded={formOpen} disabled={formLocked} onClick={onOpenExerciseForm}>К форме упражнения</button>
      </>
      : <>
        <label className="exercise-search" htmlFor="exercise-search">Поиск упражнений по названию</label>
        <input id="exercise-search" type="search" ref={search} value={query} autoComplete="off"
          onChange={event => setQuery(event.currentTarget.value)} />
        {query !== '' && <button type="button" className="secondary" onClick={() => {
          setQuery('')
          search.current?.focus()
        }}>Очистить поиск упражнений</button>}
        <div role="status" className="muted">
          {key && <p>Показано упражнений: {visibleRows.length} из {state.rows.length}</p>}
          {visibleRows.length === 0 && <p>Упражнения не найдены.</p>}
          {key && hasOpenRoutine && <p>Поиск в каталоге не меняет состав сохранённого комплекса.</p>}
        </div>
        {visibleRows.length > 0 && <ul aria-label="Сохранённые упражнения">
            {visibleRows.map(row => <li key={row.id}><strong>{row.name}</strong><span>{exerciseLabel(row.kind)}</span>
              <button type="button" className="secondary" disabled={editing !== null}
                aria-label={`Переименовать: ${row.name}`} onClick={() => {
                  setSaved(false)
                  setEditing(row)
                  setDraft(row.name)
                }}>Переименовать</button>
            </li>)}
          </ul>}
      </>)}
  </section>
    <RoutineCreate onVisibleOpenChange={setHasOpenRoutine} routineShortcutHost={routineShortcutHost} exercises={state.state === 'ready' ? state.rows : null}
      onOpenExerciseForm={onOpenExerciseForm} exerciseFormOpen={formOpen} exerciseFormLocked={formLocked}
      onOpenExerciseCatalog={() => {
        heading.current?.focus({ preventScroll: true })
        heading.current?.scrollIntoView({ block: 'center' })
      }}
      day={day} dayNavigation={dayNavigation} routineHabits={routineHabits} refreshVersion={refreshVersion} csrfToken={csrfToken} onCompletionChanged={onCompletionChanged} />
  </>
}

export function ExerciseCreate({ day, refreshVersion, csrfToken, onCompletionChanged, routineHabits, dayNavigation, routineShortcutHost }: ActivityDay) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<ExerciseKind>('repetitions')
  const [pending, setPending] = useState<ExerciseWrite | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState(false)
  const [catalogVersion, setCatalogVersion] = useState(0)
  const busy = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) field.current?.focus()
  }, [open])

  function openForm() {
    if (open) {
      field.current?.focus()
    } else {
      setCreated(false)
      setOpen(true)
    }
  }

  function close() {
    setOpen(false)
    setName('')
    setKind('repetitions')
    setError('')
    trigger.current?.focus()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return
    const trimmed = name.trim()
    if (!pending && (!trimmed || [...trimmed].length > 120)) {
      setError('Введите название от 1 до 120 символов.')
      field.current?.focus()
      return
    }

    busy.current = true
    setSaving(true)
    setError('')
    const input = pending ?? { operation_id: crypto.randomUUID(), name: trimmed, kind }
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const response = await privateFetch('/api/activity/exercises', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(input),
      })
      if (response.ok) {
        const receipt = await response.json()
        if (receipt?.operation_id !== input.operation_id || receipt.action !== 'create_exercise'
          || typeof receipt.result_id !== 'string' || !receipt.result_id) throw new Error()
        setPending(null)
        setCreated(true)
        setCatalogVersion(version => version + 1)
        close()
      } else if (response.status === 409 || (!pending && [400, 403, 404, 422].includes(response.status))) {
        setPending(null)
        setError(response.status === 404 ? 'Создание упражнений пока недоступно.'
          : 'Упражнение не сохранено. Проверьте данные и попробуйте ещё раз.')
      } else {
        throw new Error()
      }
    } catch {
      const uncertain = sent || pending !== null
      if (uncertain) setPending(input)
      setError(uncertain ? 'Не удалось подтвердить сохранение. Повторите тот же запрос, чтобы не создать дубликат.'
        : 'Не удалось подключиться. Попробуйте ещё раз.')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return <section className="exercise-create" aria-labelledby="exercise-create-heading">
    <h3 id="exercise-create-heading">Упражнения</h3>
    <button ref={trigger} type="button" className="secondary" aria-expanded={open} aria-controls="exercise-create-form"
      onClick={() => {
        if (!open) openForm()
        else if (!busy.current && !pending) close()
      }}>Добавить упражнение</button>
    {created && <p role="status">Упражнение добавлено.</p>}
    <form id="exercise-create-form" hidden={!open} onSubmit={submit}>
      <label htmlFor="exercise-name">Название упражнения</label>
      <input id="exercise-name" ref={field} value={name} disabled={saving || pending !== null}
        onChange={event => setName(event.currentTarget.value)} />
      <label htmlFor="exercise-kind">Способ учёта</label>
      <select id="exercise-kind" value={kind} disabled={saving || pending !== null}
        onChange={event => {
          const selected = kinds.find(([value]) => value === event.currentTarget.value)
          if (selected) setKind(selected[0])
        }}>
        {kinds.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" disabled={saving}>{saving ? 'Сохраняем…' : pending
        ? 'Повторить сохранение упражнения' : 'Сохранить упражнение'}</button>
      <button type="button" className="secondary" disabled={saving || pending !== null} onClick={close}>Отмена</button>
    </form>
    <ExerciseCatalog routineShortcutHost={routineShortcutHost} version={catalogVersion} day={day} dayNavigation={dayNavigation} routineHabits={routineHabits} refreshVersion={refreshVersion} csrfToken={csrfToken}
      onCompletionChanged={onCompletionChanged} onOpenExerciseForm={openForm} formOpen={open} formLocked={saving || pending !== null} />
  </section>
}
