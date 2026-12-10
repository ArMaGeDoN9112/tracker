import { useEffect, useState } from 'react'
import { RoutineWeek } from './RoutineWeek'
import { privateFetch } from './access'
import { earliestTrackingDay } from './trackingDate'

const periods = [7, 30] as const
type Period = typeof periods[number]
type Summary = { start: string; end: string; walk_days: number }
type Result = { key: string; data: Summary | null }

const calendarDayMs = 86_400_000
const firstDayMs = Date.parse(`${earliestTrackingDay}T00:00:00Z`)

const formatDate = (day: string) => day.split('-').reverse().join('.')

export function WalkWeek({ day, version, routineVersion, waitingForMark }: {
  day: string; version: string; routineVersion: string; waitingForMark: boolean
}) {
  const [open, setOpen] = useState(false)
  const [days, setDays] = useState<Period>(7)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result | null>(null)
  const key = `${version}/${days}/${attempt}`
  const current = result?.key === key ? result : null

  useEffect(() => {
    if (!open || waitingForMark) return
    const controller = new AbortController()
    async function read() {
      try {
        const query = new URLSearchParams({ end: day })
        if (days !== 7) query.set('days', String(days))
        const response = await privateFetch(`/api/activity/walk/summary?${query}`, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data: Summary = await response.json()
        // Step date labels as UTC days, independent of the device's timezone.
        const end = Date.parse(`${day}T00:00:00Z`)
        const start = Math.max(firstDayMs, end - (days - 1) * calendarDayMs)
        if (data.end !== day || data.start !== new Date(start).toISOString().slice(0, 10)
          || !Number.isInteger(data.walk_days) || data.walk_days < 0
          || data.walk_days > (end - start) / calendarDayMs + 1) throw new Error()
        if (!controller.signal.aborted) setResult({ key, data })
      } catch {
        if (!controller.signal.aborted) setResult({ key, data: null })
      }
    }
    void read()
    return () => controller.abort()
  }, [open, day, days, key, waitingForMark])

  return <section className="walk-week" aria-label="Сводка активности">
    <button type="button" aria-expanded={open} aria-controls="walk-week-content" onClick={() => {
      if (!open) setAttempt(value => value + 1)
      setOpen(!open)
    }}>Сводка активности</button>
    <div id="walk-week-content" hidden={!open}>
      {open && <div role="group" aria-label="Итоги прогулок">
        <div className="habit-mark-actions" role="group" aria-label="Период прогулок">
          {periods.map(period => <button key={period} type="button" aria-pressed={days === period}
            onClick={() => {
              if (period === days) return
              setDays(period)
              setAttempt(value => value + 1)
            }}>{period} дней</button>)}
        </div>
        {waitingForMark ? <p role="status">Сводка обновится после подтверждения отметки.</p>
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
          </>}
      </div>}
      {open && <>
        <p className="muted habit-summary-range">Комплексы за 7 дней</p>
        <RoutineWeek key={`${day}/${routineVersion}`} day={day} />
      </>}
    </div>
  </section>
}
