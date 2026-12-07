import { useEffect, useRef, useState } from 'react'
import { privateFetch } from './access'
import { localMinute } from './time'

export type MarkStatus = 'done' | 'not_done'
type Mark = { habit_id: string; status: MarkStatus; revision: number }
type MarksDay = { day: string; marks: Mark[]; cleared_marks?: Pick<Mark, 'habit_id' | 'revision'>[] }
type MarksState = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: MarksDay }
type MarkWrite = {
  habitId: string
  body: { operation_id: string; day: string; status: MarkStatus | null; expected_revision: number }
}

export function useHabitMarks(enabled: boolean, csrfToken: () => Promise<string>,
  selected: string | null, onSelect: (day: string | null) => void) {
  const [marks, setMarks] = useState<MarksState>({ state: 'loading' })
  const [generation, setGeneration] = useState(0)
  const [serverToday, setServerToday] = useState('')
  const today = selected ? localMinute(new Date().toISOString()).slice(0, 10) : serverToday
  const [pending, setPending] = useState<MarkWrite | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    async function read() {
      try {
        const query = selected ? `?day=${encodeURIComponent(selected)}` : ''
        const response = await privateFetch(`/api/habits/marks${query}`, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data: MarksDay = await response.json()
        if (!controller.signal.aborted) {
          if (!selected) setServerToday(data.day)
          setMarks({ state: 'ready', data })
        }
      } catch {
        if (!controller.signal.aborted) setMarks({ state: 'error' })
      }
    }
    void read()
    return () => controller.abort()
  }, [enabled, generation, selected])

  function refresh() {
    setMarks({ state: 'loading' })
    setGeneration(current => current + 1)
  }

  function selectDay(day: string | null) {
    if (pending || busy.current) return
    if (day && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today || day < '0001-01-01')) return
    onSelect(day === today ? null : day)
    setError('')
    refresh()
  }

  async function send(input: MarkWrite) {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    setError('')
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const response = await privateFetch(`/api/habits/${input.habitId}/marks`, {
        method: 'POST',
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
        if (!pending || [404, 409, 422].includes(response.status)) {
          setPending(null)
          if (response.status === 409 || response.status === 422) refresh()
        }
        setError(details?.message ?? 'Не удалось сохранить отметку.')
        return
      }
      if (response.status !== 401) throw new Error()
    } catch {
      if (sent) setPending(input)
      setError(sent ? 'Не удалось подтвердить отметку. Повторите сохранение.'
        : 'Не удалось подключиться. Попробуйте ещё раз.')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  function mark(habitId: string, status: MarkStatus | null) {
    if (pending || marks.state !== 'ready') return
    const current = marks.data.marks.find(item => item.habit_id === habitId)
    if ((current?.status ?? null) === status) return
    const cleared = marks.data.cleared_marks?.find(item => item.habit_id === habitId)
    void send({ habitId, body: {
      day: marks.data.day, status, expected_revision: current?.revision ?? cleared?.revision ?? 0,
      operation_id: crypto.randomUUID(),
    } })
  }

  function retry() {
    if (pending) void send(pending)
  }

  return { marks, generation, today, selectedDay: selected ?? today, selectDay, refresh, pending, saving, error, mark, retry }
}
