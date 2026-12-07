import { useEffect, useRef, useState, type FormEvent } from 'react'
import { privateFetch } from './access'

type Fields = { name: string; description: string }
type HabitMetadata = Fields & { id: string; revision: number }
type Write = Fields & { operation_id: string; expected_revision: number }
type Outcome = 'saved' | 'conflict' | 'missing'

export function HabitMetadataEditor({ habit, csrfToken, onCancel, onComplete }: {
  habit: HabitMetadata
  csrfToken: () => Promise<string>
  onCancel: () => void
  onComplete: (outcome: Outcome) => void
}) {
  const [draft, setDraft] = useState<Fields>({ name: habit.name, description: habit.description })
  const [revision] = useState(habit.revision)
  const [pending, setPending] = useState<Write | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const nameInput = useRef<HTMLInputElement>(null)
  useEffect(() => { nameInput.current?.focus() }, [])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return
    const name = draft.name.trim()
    if (!pending && !name) {
      setError('Введите название привычки.')
      return
    }
    const input = pending ?? {
      name, description: draft.description.trim(), expected_revision: revision, operation_id: crypto.randomUUID(),
    }
    busy.current = true
    setSaving(true)
    setError('')
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const response = await privateFetch(`/api/habits/${encodeURIComponent(habit.id)}/metadata`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(input),
      })
      if (response.ok || response.status === 409 || response.status === 404) {
        onComplete(response.ok ? 'saved' : response.status === 409 ? 'conflict' : 'missing')
        return
      }
      if (response.status === 401) return
      if (!pending && [400, 403, 413, 422].includes(response.status)) {
        const details: { message?: string } | null = await response.json().catch(() => null)
        setError(details?.message ?? 'Не удалось сохранить карточку. Проверьте данные.')
        return
      }
      throw new Error()
    } catch {
      if (sent) setPending(input)
      setError(sent || pending
        ? 'Не удалось подтвердить правку привычки. Повторите то же сохранение.'
        : 'Не удалось подключиться. Попробуйте ещё раз.')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return <form className="habit-metadata-editor" aria-label="Редактирование карточки привычки"
    aria-busy={saving} onSubmit={save}>
    <fieldset disabled={saving || pending !== null}>
      <label htmlFor={`habit-edit-name-${habit.id}`}>Название привычки</label>
      <input id={`habit-edit-name-${habit.id}`} ref={nameInput} value={draft.name} required maxLength={120}
        onChange={event => setDraft({ ...draft, name: event.target.value })} />
      <label htmlFor={`habit-edit-description-${habit.id}`}>Описание привычки (необязательно)</label>
      <textarea id={`habit-edit-description-${habit.id}`} rows={2} maxLength={500}
        value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} />
    </fieldset>
    <div className="habit-mark-actions">
      <button className="primary-action" type="submit" disabled={saving}>
        {saving ? 'Сохраняем…' : pending ? 'Повторить правку привычки' : 'Сохранить карточку'}
      </button>
      <button type="button" disabled={saving || pending !== null} onClick={onCancel}>Отменить правку</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </form>
}
