import { useEffect, useRef, useState, type FormEvent } from 'react'
import { privateFetch } from './access'

const kinds = [
  ['repetitions', 'Повторения'],
  ['time', 'Время'],
  ['check', 'Отметка'],
] as const

type ExerciseKind = typeof kinds[number][0]
type ExerciseWrite = { operation_id: string; name: string; kind: ExerciseKind }

export function ExerciseCreate({ csrfToken }: { csrfToken: () => Promise<string> }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<ExerciseKind>('repetitions')
  const [pending, setPending] = useState<ExerciseWrite | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState(false)
  const busy = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) field.current?.focus()
  }, [open])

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
        if (!open) {
          setCreated(false)
          setOpen(true)
        } else if (!busy.current && !pending) close()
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
  </section>
}
