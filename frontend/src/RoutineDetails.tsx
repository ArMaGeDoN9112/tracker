import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { privateFetch } from './access'

type MarkInput = { operation_id: string; routine_id: string; day: string }
type CancelInput = { operation_id: string; completion_id: string; expected_revision: number }
type Write = { action: 'complete_routine'; day: string; body: MarkInput }
  | { action: 'cancel_routine_completion'; day: string; body: CancelInput }
type Completion = { id: string; revision: number }
type ReadResult = { key: string } & (
  { state: 'marked'; completion: Completion } | { state: 'empty' | 'error' }
)

export function RoutineDetails({ name, routineId, day, refreshVersion, csrfToken, onCompletionRemoved, children }: {
  name: string
  routineId: string
  day: string
  refreshVersion: number
  csrfToken: () => Promise<string>
  onCompletionRemoved: () => void
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [read, setRead] = useState<ReadResult | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [pending, setPending] = useState<Write | null>(null)
  const [saving, setSaving] = useState<Write | null>(null)
  const [error, setError] = useState<{day: string; text: string} | null>(null)
  const [confirmKey, setConfirmKey] = useState<string | null>(null)
  const busy = useRef(false)
  const removeButton = useRef<HTMLButtonElement>(null)
  const keepButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const key = `${routineId}/${day}/${refreshVersion}/${attempt}`
  const current = read?.key === key ? read : null
  const confirming = current?.state === 'marked' && confirmKey === key

  useEffect(() => { setConfirmKey(null) }, [key])
  useLayoutEffect(() => {
    if (confirming) keepButton.current?.focus()
    else if (restoreFocus.current) {
      restoreFocus.current = false
      removeButton.current?.focus()
    }
  }, [confirming])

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
        const record = data?.completion
        if (data?.day !== day || data.routine_id !== routineId || (record !== null
          && (typeof record?.id !== 'string' || !record.id
            || !Number.isSafeInteger(record.revision) || record.revision < 1))) throw new Error()
        if (!controller.signal.aborted) setRead(record === null ? {key, state: 'empty'}
          : {key, state: 'marked', completion: {id: record.id, revision: record.revision}})
      } catch {
        if (!controller.signal.aborted) setRead({key, state: 'error'})
      }
    }
    void load()
    return () => controller.abort()
  }, [open, day, routineId, key])

  async function send(input: Write) {
    if (busy.current) return
    busy.current = true
    setSaving(input)
    setConfirmKey(null)
    setError(null)
    let uncertain = pending !== null
    const cancel = input.action === 'cancel_routine_completion'
    try {
      const csrf = await csrfToken()
      uncertain = true
      const response = await privateFetch(cancel ? '/api/activity/routine-completions/cancel'
        : '/api/activity/routine-completions', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
        body: JSON.stringify(input.body),
      })
      if (response.ok) {
        const receipt = await response.json()
        if (receipt?.operation_id !== input.body.operation_id || receipt.action !== input.action
          || typeof receipt.result_id !== 'string' || !receipt.result_id
          || (cancel && (receipt.result_id !== input.body.completion_id
            || receipt.revision !== input.body.expected_revision + 1))) throw new Error()
        if (cancel) onCompletionRemoved()
      } else if (response.status === 409 || (cancel && response.status === 404)) {
        const conflict = await response.json()
        if (cancel) {
          onCompletionRemoved()
          setError({day: input.day, text: 'Отметка уже изменилась. Проверьте обновлённое состояние.'})
        } else if (conflict?.code !== 'routine_already_completed') {
          setError({day: input.day, text: 'Не удалось сохранить отметку. Проверьте обновлённое состояние.'})
        }
      } else if (!pending && [400, 403, 404, 422].includes(response.status)) {
        setError({day: input.day, text: cancel ? 'Отметка не снята. Попробуйте ещё раз.'
          : 'Отметка не сохранена. Проверьте дату и попробуйте ещё раз.'})
      } else {
        throw new Error()
      }
      uncertain = false
      // A receipt confirms the operation, not the current day or whether the record still exists.
      setAttempt(n => n + 1)
    } catch {
      setError({day: input.day, text: !uncertain ? 'Не удалось подключиться. Попробуйте ещё раз.'
        : cancel ? 'Не удалось подтвердить снятие. Повторите тот же запрос.'
          : 'Не удалось подтвердить отметку. Повторите тот же запрос.'})
    } finally {
      setPending(uncertain ? input : null)
      setSaving(null)
      busy.current = false
    }
  }

  return <details onToggle={event => {
    const next = event.currentTarget.open
    if (next && !open) setAttempt(n => n + 1)
    if (!next) setConfirmKey(null)
    setOpen(next)
  }}><summary>{name}</summary>
    {day && <div>
      {saving ? <p role="status">
        {saving.action === 'cancel_routine_completion' ? 'Снимаем отметку комплекса' : 'Сохраняем отметку комплекса'}
        {saving.day !== day ? ` за ${saving.day}` : ''}…
      </p> : !pending && <>
        {!current && <p role="status">Загружаем отметку комплекса…</p>}
        {current?.state === 'marked' && <p role="status">Комплекс выполнен</p>}
        {current?.state === 'error' && <>
          <p role="alert" className="error">Не удалось загрузить отметку комплекса.</p>
          <button type="button" className="secondary" onClick={() => {
            setError(null)
            setAttempt(n => n + 1)
          }}>Повторить загрузку отметки комплекса</button>
        </>}
      </>}
      {(pending || error?.day === day) && error && <p role="alert" className="error">{error.text}</p>}
      {pending
        ? <button type="button" disabled={saving !== null} onClick={() => void send(pending)}>
          {pending.action === 'cancel_routine_completion' ? 'Повторить снятие отметки комплекса' : 'Повторить отметку комплекса'}
          {pending.day !== day ? ` за ${pending.day}` : ''}
        </button>
        : !saving && (current?.state === 'empty'
          ? <button type="button" onClick={() => void send({
            action: 'complete_routine', day,
            body: {operation_id: crypto.randomUUID(), routine_id: routineId, day},
          })}>Отметить выполнение комплекса</button>
          : current?.state === 'marked' && <>
            <button type="button" ref={removeButton} className="secondary" hidden={confirming}
              onClick={() => setConfirmKey(key)}>Снять отметку комплекса</button>
            {confirming && <div role="group" aria-label="Подтверждение снятия отметки комплекса">
              <p>Снять отметку за {day}?</p>
              <button type="button" ref={keepButton} className="secondary" onClick={() => {
                restoreFocus.current = true
                setConfirmKey(null)
              }}>Оставить отметку</button>
              <button type="button" onClick={() => void send({
                action: 'cancel_routine_completion', day,
                body: {operation_id: crypto.randomUUID(), completion_id: current.completion.id,
                  expected_revision: current.completion.revision},
              })}>Подтвердить снятие</button>
            </div>}
          </>)}
    </div>}
    {children}
  </details>
}
