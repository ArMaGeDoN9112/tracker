import { useEffect, useRef, useState } from 'react'
import { privateFetch } from './access'
import { WalkWeek } from './WalkWeek'

type WalkDay = { day: string; walked: boolean; revision: number }
type WalkWrite = { operation_id: string; day: string; walked: boolean; expected_revision: number }
type WalkRead = { key: string; kind: 'ready'; data: WalkDay } | { key: string; kind: 'error' }

export function WalkMark({ day, onToday, quantityDraftOpen, refreshVersion, routineVersion, dayLocked, csrfToken, onLockChange, routineShortcutRef }: {
  routineShortcutRef: (host: HTMLDivElement | null) => void
  onToday: () => void; quantityDraftOpen: boolean
  day: string; refreshVersion: number; routineVersion: number; dayLocked: boolean
  csrfToken: () => Promise<string>; onLockChange: (locked: boolean) => void
}) {
  const [result, setResult] = useState<WalkRead | null>(null)
  const [reload, setReload] = useState(0)
  const [pending, setPending] = useState<WalkWrite | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<{ day: string; text: string } | null>(null)
  const busy = useRef(false)
  const key = `${day}/${refreshVersion}/${reload}`
  const current = result?.key === key ? result : null

  useEffect(() => {
    const controller = new AbortController()
    async function read() {
      try {
        const response = await privateFetch(`/api/activity/walk?day=${encodeURIComponent(day)}`, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data: WalkDay = await response.json()
        if (data.day !== day || typeof data.walked !== 'boolean'
          || !Number.isSafeInteger(data.revision) || data.revision < 0
          || (data.walked && data.revision === 0)) throw new Error()
        if (!controller.signal.aborted) setResult({ key, kind: 'ready', data })
      } catch {
        if (!controller.signal.aborted) setResult({ key, kind: 'error' })
      }
    }
    void read()
    return () => controller.abort()
  }, [day, key])

  async function send(input: WalkWrite) {
    if (busy.current) return
    busy.current = true
    onLockChange(true)
    setSaving(true)
    setError(null)
    let uncertain = pending !== null
    try {
      const csrf = await csrfToken()
      uncertain = true
      const response = await privateFetch('/api/activity/walk', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(input),
      })
      if (!response.ok && ![403, 409, 422].includes(response.status)) throw new Error()
      uncertain = false
      // An idempotent replay confirms the operation, not the current day state.
      setReload(value => value + 1)
      if (!response.ok) setError({
        day: input.day,
        text: response.status === 409
          ? 'Отметка прогулки изменилась. Проверьте обновлённое состояние.'
          : 'Прогулка не сохранена. Проверьте дату и повторите попытку.',
      })
    } catch {
      setError({ day: input.day, text: uncertain
        ? 'Не удалось подтвердить отметку прогулки. Повторите сохранение.'
        : 'Не удалось подключиться. Попробуйте ещё раз.' })
    } finally {
      setPending(uncertain ? input : null)
      setSaving(false)
      onLockChange(uncertain)
      busy.current = false
    }
  }

  const markDay = pending?.day ?? day

  return <section className="walk-mark" aria-labelledby="walk-mark-heading">
    <h3 id="walk-mark-heading">Прогулка</h3>
    <p id="walk-mark-day" className="muted">
      День по Москве: <time dateTime={markDay}>{markDay.split('-').reverse().join('.')}</time>.
    </p>
    {!current && <p role="status">Загружаем отметку прогулки…</p>}
    {current?.kind === 'error' && <>
      <p className="error" role="alert">Не удалось загрузить отметку прогулки.</p>
      <button type="button" disabled={saving || pending !== null} onClick={() => {
        setError(null)
        setReload(value => value + 1)
      }}>Повторить загрузку прогулки</button>
    </>}
    {current?.kind === 'ready' && !pending && <p role="status">
      {saving ? 'Сохраняем отметку прогулки…' : current.data.walked ? 'Прогулка отмечена' : 'Нет записи'}
    </p>}
    {error?.day === day && <p className="error" role="alert">{error.text}</p>}
    {pending
      ? <button type="button" aria-describedby="walk-mark-day" disabled={saving} onClick={() => void send(pending)}>Повторить сохранение прогулки</button>
      : current?.kind === 'ready' && <button type="button" aria-describedby="walk-mark-day" disabled={saving || dayLocked} onClick={() => void send({
        operation_id: crypto.randomUUID(), day: current.data.day,
        walked: !current.data.walked, expected_revision: current.data.revision,
      })}>{current.data.walked ? 'Снять отметку прогулки' : 'Отметить прогулку'}</button>}
    <WalkWeek routineShortcutRef={routineShortcutRef} day={day} dayLocked={dayLocked} onToday={onToday} quantityDraftOpen={quantityDraftOpen} version={key} routineVersion={`${refreshVersion}/${routineVersion}`} waitingForMark={saving || pending !== null} />
  </section>
}
