import { useEffect, useRef, useState, type FormEvent } from 'react'
import { privateFetch } from './access'

type Exercise = { id: string; name: string; kind: 'repetitions' | 'time' | 'check' }
type RoutineItem = { exercise_id: string; planned_count: number | null }
type SavedRoutine = { id: string; name: string; items: RoutineItem[] }
type RoutineWrite = { operation_id: string; name: string; items: RoutineItem[] }
type DraftItem = { key: number; exercise: Exercise; count: string }
type RoutineState = { state: 'loading' | 'error' } | { state: 'ready'; rows: SavedRoutine[] }
const path = '/api/activity/routines'
const maxPlan = 1_000_000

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
    && 'items' in value && Array.isArray(value.items) && value.items.every(isRoutineItem)
}

function unit(kind: Exercise['kind']) {
  return kind === 'time' ? 'сек' : kind === 'repetitions' ? 'повт.' : null
}

export function RoutineCreate({ exercises, csrfToken }: {
  exercises: readonly Exercise[] | null
  csrfToken: () => Promise<string>
}) {
  const [state, setState] = useState<RoutineState>({state: 'loading'})
  const [reload, setReload] = useState(0)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [exerciseId, setExerciseId] = useState('')
  const [items, setItems] = useState<DraftItem[]>([])
  const [saving, setSaving] = useState(false)
  const [pending, setPending] = useState<RoutineWrite | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const nextId = useRef(0)
  const busy = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const locked = saving || pending !== null
  const byId = new Map(exercises?.map(exercise => [exercise.id, exercise]))
  const selected = byId.get(exerciseId)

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

  function close() {
    setOpen(false)
    setName('')
    setItems([])
    setExerciseId('')
    setError('')
    trigger.current?.focus()
  }

  function add() {
    if (!selected || locked || items.length >= 100) return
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
      if (!items.length || items.length > 100) {
        setError('Добавьте от 1 до 100 упражнений.')
        return
      }
      if (items.some(row => row.count !== '' && (!/^\d+$/.test(row.count) || +row.count < 1 || +row.count > maxPlan))) {
        setError('Укажите целое число от 1 до 1 000 000 или оставьте поле пустым.')
        return
      }
      input = {
        operation_id: crypto.randomUUID(), name: title,
        items: items.map(row => ({exercise_id: row.exercise.id, planned_count: row.count === '' ? null : +row.count})),
      }
    }

    busy.current = true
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

  return <section className="routine-catalog" aria-labelledby="routine-catalog-heading">
    <h4 id="routine-catalog-heading" ref={heading} tabIndex={-1}>Комплексы упражнений</h4>
    <button ref={trigger} type="button" className="secondary" aria-expanded={open} aria-controls="routine-create"
      onClick={() => {
        if (!open) { setSaved(false); setOpen(true) }
        else if (!busy.current && !pending) close()
      }}>Создать комплекс</button>
    {saved && <p role="status">Комплекс сохранён.</p>}
    <form id="routine-create" aria-label="Новый комплекс" hidden={!open} onSubmit={submit}>
      <label htmlFor="routine-name">Название комплекса</label>
      <input id="routine-name" ref={nameInput} value={name} disabled={locked} onChange={event => setName(event.currentTarget.value)} />
      <label htmlFor="routine-exercise">Упражнение из каталога</label>
      <select id="routine-exercise" value={selected?.id ?? ''} disabled={locked || !exercises?.length || items.length >= 100}
        onChange={event => setExerciseId(event.currentTarget.value)}>
        <option value="">Выберите упражнение</option>
        {exercises?.map(row => <option key={row.id} value={row.id}>
          {row.name} ({unit(row.kind) ?? 'отметка'})
        </option>)}
      </select>
      {exercises?.length === 0 && <p>Сначала добавьте упражнение в каталог.</p>}
      {exercises === null && <p>Упражнения пока недоступны. После загрузки каталога можно продолжить.</p>}
      <button type="button" className="secondary" disabled={locked || !selected || items.length >= 100}
        onClick={add}>Добавить в комплекс</button>
      {items.length > 0 && <ol aria-label="Состав нового комплекса">{items.map((item, index) => {
        const label = unit(item.exercise.kind)
        return <li key={item.key}><strong>{byId.get(item.exercise.id)?.name ?? item.exercise.name}</strong>
          {label && <label>План {index + 1} ({label}, необязательно)
            <input inputMode="numeric" value={item.count} disabled={locked} onChange={event => {
              const count = event.currentTarget.value
              setItems(rows => rows.map(row => row.key === item.key ? {...row, count} : row))
            }} />
          </label>}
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
    {state.state === 'ready' && (state.rows.length === 0 ? <p>Комплексов пока нет.</p>
      : <ul aria-label="Сохранённые комплексы">{state.rows.map(row => <li key={row.id}>
        <details><summary>{row.name}</summary>
          <ol aria-label="Состав комплекса">{row.items.map((item, i) => {
            const exercise = byId.get(item.exercise_id)
            const label = exercise ? unit(exercise.kind) : null
            return <li key={i}>{exercise?.name ?? 'Упражнение из каталога'}
              {item.planned_count !== null && label && ` · ${item.planned_count} ${label}`}</li>
          })}</ol>
        </details>
      </li>)}</ul>)}
  </section>
}
