import { useEffect, useRef, useState, type ReactNode } from 'react'
import { privateFetch } from './access'

type MarkInput = { operation_id: string; routine_id: string; day: string }
type ReadResult = { key: string; state: 'marked' | 'empty' | 'error' }

export function RoutineDetails({ name, routineId, day, refreshVersion, csrfToken, children }: {
  name: string
  routineId: string
  day: string
  refreshVersion: number
  csrfToken: () => Promise<string>
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [read, setRead] = useState<ReadResult | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [pending, setPending] = useState<MarkInput | null>(null)
  const [saving, setSaving] = useState<MarkInput | null>(null)
  const [error, setError] = useState<{day: string; text: string} | null>(null)
  const busy = useRef(false)
  const key = `${routineId}/${day}/${refreshVersion}/${attempt}`
  const current = read?.key === key ? read.state : null

  useEffect(() => {
    if (!open || !day) return
    const controller = new AbortController()
    async function load() {
      try {
        const response = await privateFetch(
          `/api/activity/routines/${encodeURIComponent(routineId)}/completion?day=${encodeURIComponent(day)}`,
          {signal: controller.signal},
        )
        if (!response.ok) throw new Error()
        const data = await response.json()
        if (data?.day !== day || data.routine_id !== routineId || (data.completion !== null
          && (typeof data.completion?.id !== 'string' || !data.completion.id))) throw new Error()
        if (!controller.signal.aborted) setRead({key, state: data.completion === null ? 'empty' : 'marked'})
      } catch {
        if (!controller.signal.aborted) setRead({key, state: 'error'})
      }
    }
    void load()
    return () => controller.abort()
  }, [open, day, routineId, key])

  async function mark(input: MarkInput) {
    if (busy.current) return
    busy.current = true
    setSaving(input)
    setError(null)
    let uncertain = pending !== null
    try {
      const csrf = await csrfToken()
      uncertain = true
      const response = await privateFetch('/api/activity/routine-completions', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
        body: JSON.stringify(input),
      })
      if (response.ok) {
        const receipt = await response.json()
        if (receipt?.operation_id !== input.operation_id || receipt.action !== 'complete_routine'
          || typeof receipt.result_id !== 'string' || !receipt.result_id) throw new Error()
      } else if (response.status === 409) {
        const conflict = await response.json()
        if (conflict?.code !== 'routine_already_completed') {
          setError({day: input.day, text: 'Не удалось сохранить отметку. Проверьте обновлённое состояние.'})
        }
      } else if (!pending && [400, 403, 404, 422].includes(response.status)) {
        setError({day: input.day, text: 'Отметка не сохранена. Проверьте дату и попробуйте ещё раз.'})
      } else {
        throw new Error()
      }
      uncertain = false
      // A receipt confirms the operation, not the current day or whether the record still exists.
      setAttempt(n => n + 1)
    } catch {
      setError({day: input.day, text: uncertain ? 'Не удалось подтвердить отметку. Повторите тот же запрос.'
        : 'Не удалось подключиться. Попробуйте ещё раз.'})
    } finally {
      setPending(uncertain ? input : null)
      setSaving(null)
      busy.current = false
    }
  }

  return <details onToggle={event => {
    const next = event.currentTarget.open
    if (next && !open) setAttempt(n => n + 1)
    setOpen(next)
  }}><summary>{name}</summary>
    {day && <div>
      {saving ? <p role="status">
        Сохраняем отметку комплекса{saving.day !== day ? ` за ${saving.day}` : ''}…
      </p> : !pending && <>
        {!current && <p role="status">Загружаем отметку комплекса…</p>}
        {current === 'marked' && <p role="status">Комплекс выполнен</p>}
        {current === 'error' && <>
          <p role="alert" className="error">Не удалось загрузить отметку комплекса.</p>
          <button type="button" className="secondary" onClick={() => {
            setError(null)
            setAttempt(n => n + 1)
          }}>Повторить загрузку отметки комплекса</button>
        </>}
      </>}
      {(pending || error?.day === day) && error && <p role="alert" className="error">{error.text}</p>}
      {pending
        ? <button type="button" disabled={saving !== null} onClick={() => void mark(pending)}>
          Повторить отметку комплекса{pending.day !== day ? ` за ${pending.day}` : ''}
        </button>
        : current === 'empty' && <button type="button" disabled={saving !== null} onClick={() => void mark({
          operation_id: crypto.randomUUID(), routine_id: routineId, day,
        })}>Отметить выполнение комплекса</button>}
    </div>}
    {children}
  </details>
}
