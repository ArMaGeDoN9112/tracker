import { useEffect, useRef, useState } from 'react'
import { privateFetch } from './access'

type Total = { habit_id: string; amount: string; unit: string }
type Quantity = Total & { id: string; revision: number }
type QuantityDay = { day: string; totals: Total[]; quantities: Quantity[] }
type QuantityLoad = { state: 'loading' | 'error'; day: string } | { state: 'ready'; day: string; data: QuantityDay }
type QuantityWrite = { habitId: string; day: string } & (
  { method: 'POST'; body: { operation_id: string; day: string; amount: string } }
  | { method: 'PUT'; id: string; body: { operation_id: string; expected_revision: number; amount: string } }
)
type QuantityEdit = { day: string; habitId: string; id: string; revision: number; amount: string }

const draftKey = (day: string, id: string) => `${day}/${id}`

export function useHabitQuantities(day: string, csrfToken: () => Promise<string>) {
  const [load, setLoad] = useState<QuantityLoad>({ state: 'loading', day })
  const [version, setVersion] = useState(0)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [editing, setEditing] = useState<QuantityEdit | null>(null)
  const [pending, setPending] = useState<QuantityWrite | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<{ habitId: string; day: string; text: string } | null>(null)
  const busy = useRef(false)

  useEffect(() => {
    if (!day) return
    const controller = new AbortController()
    async function read() {
      try {
        const response = await privateFetch(`/api/habits/quantities?day=${encodeURIComponent(day)}`, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data: QuantityDay = await response.json()
        if (!controller.signal.aborted) setLoad({ state: 'ready', day, data })
      } catch {
        if (!controller.signal.aborted) setLoad({ state: 'error', day })
      }
    }
    void read()
    return () => controller.abort()
  }, [day, version])

  const current: QuantityLoad = load.day === day ? load : { state: 'loading', day }

  function refresh() {
    setLoad({ state: 'loading', day })
    setVersion(value => value + 1)
  }

  async function send(input: QuantityWrite) {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    const fail = (text: string) => setError({ habitId: input.habitId, day: input.day, text })
    let sent = false
    try {
      const csrf = await csrfToken()
      sent = true
      const suffix = input.method === 'PUT' ? `/${input.id}` : ''
      const response = await privateFetch(`/api/habits/${input.habitId}/quantities${suffix}`, {
        method: input.method,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(input.body),
      })
      if (response.ok) {
        setPending(null)
        if (input.method === 'PUT') setEditing(null)
        else setDrafts(values => {
          const next = { ...values }
          delete next[draftKey(input.day, input.habitId)]
          return next
        })
        refresh()
        return
      }
      if ([400, 403, 404, 409, 413, 422].includes(response.status)) {
        const details: { message?: string } | null = await response.json().catch(() => null)
        if (!pending || [404, 409, 422].includes(response.status)) setPending(null)
        if (input.method === 'PUT' && [404, 409].includes(response.status)) {
          setEditing(null)
          refresh()
        }
        fail(details?.message ?? 'Не удалось сохранить количество.')
        return
      }
      if (response.status !== 401) throw new Error()
    } catch {
      if (sent) setPending(input)
      fail(sent ? 'Не удалось подтвердить количество. Повторите сохранение.'
        : 'Не удалось подключиться. Попробуйте ещё раз.')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  function add(habitId: string) {
    if (pending || current.state !== 'ready') return
    const amount = (drafts[draftKey(day, habitId)] ?? '').trim()
    if (!amount) {
      setError({ habitId, day, text: 'Введите количество.' })
      return
    }
    void send({ habitId, day, method: 'POST', body: { day, amount, operation_id: crypto.randomUUID() } })
  }

  const edit = editing?.day === day ? editing : null

  function startEdit(item: Quantity) {
    if (busy.current || pending) return
    setError(null)
    setEditing({ day, habitId: item.habit_id, id: item.id, revision: item.revision, amount: item.amount.replace('.', ',') })
  }

  function saveEdit() {
    if (pending || current.state !== 'ready' || !edit) return
    if (!edit.amount.trim()) {
      setError({ habitId: edit.habitId, day, text: 'Введите количество.' })
      return
    }
    void send({ day, habitId: edit.habitId, id: edit.id, method: 'PUT', body: {
      amount: edit.amount.trim(), expected_revision: edit.revision, operation_id: crypto.randomUUID(),
    } })
  }

  return {
    edit, startEdit, saveEdit,
    changeEdit: (amount: string) => setEditing(previous => previous ? { ...previous, amount } : null),
    cancelEdit: () => { setEditing(null); setError(null) },
    current, refresh, pending, saving, error: error?.day === day ? error : null, add,
    amount: (id: string) => drafts[draftKey(day, id)] ?? '',
    change: (id: string, value: string) => setDrafts(previous => ({ ...previous, [draftKey(day, id)]: value })),
    retry: () => { if (pending) void send(pending) },
  }
}
