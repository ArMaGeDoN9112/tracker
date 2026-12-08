import { useEffect, useState } from 'react'
import { privateFetch } from './access'

type Week = { start: string; end: string; walk_days: number }
type Result = { key: string; data: Week | null }

const formatDate = (day: string) => day.split('-').reverse().join('.')

export function WalkWeek({ day, version, waitingForMark }: {
  day: string; version: string; waitingForMark: boolean
}) {
  const [open, setOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result | null>(null)
  const key = `${version}/${attempt}`
  const current = result?.key === key ? result : null

  useEffect(() => {
    if (!open || waitingForMark) return
    const controller = new AbortController()
    async function read() {
      try {
        const response = await privateFetch(`/api/activity/walk/summary?end=${encodeURIComponent(day)}`, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data: Week = await response.json()
        if (data.end !== day || !/^\d{4}-\d{2}-\d{2}$/.test(data.start) || data.start > day
          || !Number.isInteger(data.walk_days) || data.walk_days < 0 || data.walk_days > 7) throw new Error()
        if (!controller.signal.aborted) setResult({ key, data })
      } catch {
        if (!controller.signal.aborted) setResult({ key, data: null })
      }
    }
    void read()
    return () => controller.abort()
  }, [open, day, key, waitingForMark])

  return <section className="walk-week" aria-label="Прогулки за 7 дней">
    <button type="button" aria-expanded={open} aria-controls="walk-week-content" onClick={() => {
      if (!open) setAttempt(value => value + 1)
      setOpen(!open)
    }}>Прогулки за 7 дней</button>
    <div id="walk-week-content" hidden={!open}>
      {open && (waitingForMark ? <p role="status">Сводка обновится после подтверждения отметки.</p>
        : !current ? <p role="status">Загружаем сводку прогулок…</p>
        : !current.data ? <>
          <p role="alert" className="error">Не удалось загрузить сводку прогулок.</p>
          <button type="button" onClick={() => setAttempt(value => value + 1)}>Повторить загрузку сводки прогулок</button>
        </> : <>
          <p className="muted habit-summary-range">
            Период по Москве: <time dateTime={current.data.start}>{formatDate(current.data.start)}</time>
            {' – '}<time dateTime={current.data.end}>{formatDate(current.data.end)}</time>
          </p>
          <p role="status">Дней с прогулкой: {current.data.walk_days}</p>
        </>)}
    </div>
  </section>
}
