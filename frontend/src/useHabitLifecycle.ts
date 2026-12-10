import { useEffect, useRef, useState } from 'react'
import { privateFetch } from './access'

export type HabitState = 'active' | 'paused' | 'archived'
export type HabitStateEntry = {
  habit_id: string; status: HabitState | null; today_status: HabitState; revision: number
  archived_since?: string | null
  scheduled: { day: string; status: HabitState } | null
}
type StateDay = { day: string; today: string; next_effective_day: string; habits: HabitStateEntry[] }
type StateRead = { key: string; state: 'error' } | { key: string; state: 'ready'; data: StateDay }
type StateWrite = {
  habitId: string
  body: { operation_id: string; status: HabitState; expected_revision: number; effective_day: string }
}

export function useHabitLifecycle(day: string, version: number, csrfToken: () => Promise<string>) {
  const [read, setRead] = useState<StateRead | null>(null)
  const [generation, setGeneration] = useState(0)
  const [pending, setPending] = useState<StateWrite | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const key = `${day}/${version}/${generation}`
  const fresh = read?.key === key
  const current = fresh || (read?.state === 'ready' && read.data.day === day) ? read : null

  useEffect(() => {
    if (!day) return
    const controller = new AbortController()
    async function load() {
      try {
        const response = await privateFetch(`/api/habits/lifecycle?day=${encodeURIComponent(day)}`, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data: StateDay = await response.json()
        if (!controller.signal.aborted) setRead({ key, state: 'ready', data })
      } catch {
        if (!controller.signal.aborted) setRead({ key, state: 'error' })
      }
    }
    void load()
    return () => controller.abort()
  }, [day, key])

  function refresh() {
    setGeneration(current => current + 1)
  }

  async function send(input: StateWrite) {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    setError('')
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const response = await privateFetch(`/api/habits/${encodeURIComponent(input.habitId)}/lifecycle`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(input.body),
      })
      if (response.ok) {
        setPending(null)
        refresh()
        return
      }
      if ([400, 403, 404, 409, 413, 422].includes(response.status)) {
        const details: { message?: string } | null = await response.json().catch(() => null)
        setPending(null)
        refresh()
        setError(details?.message ?? 'Не удалось изменить состояние привычки.')
        return
      }
      if (response.status !== 401) throw new Error()
    } catch {
      if (sent) setPending(input)
      setError(sent ? 'Не удалось подтвердить изменение. Повторите тот же запрос.' : 'Не удалось подключиться. Попробуйте ещё раз.')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  function schedule(entry: HabitStateEntry, status: HabitState) {
    if (pending || !fresh || current?.state !== 'ready' || (entry.scheduled?.status ?? entry.today_status) === status) return
    void send({ habitId: entry.habit_id, body: {
      status, operation_id: crypto.randomUUID(), expected_revision: entry.revision,
      effective_day: current.data.next_effective_day,
    } })
  }

  return { current, fresh, generation, refresh, pending, saving, error, schedule, retry: () => { if (pending) void send(pending) } }
}
