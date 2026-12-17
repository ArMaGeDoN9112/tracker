import { useEffect, useState } from 'react'
import { RoutineWeek } from './RoutineWeek'
import { privateFetch } from './access'
import { ActivitySummaryRange, activityDayCount, activityPeriods, activityStart, formatDate, type ActivityPeriod } from './ActivitySummaryRange'

type Summary = { start: string; end: string; walk_days: number; last_walk_day?: string | null }
type Result = { key: string; data: Summary | null }

export function WalkWeek({ day, dayLocked, onToday, quantityDraftOpen, version, routineVersion, waitingForMark, routineShortcutRef }: {
  routineShortcutRef: (host: HTMLDivElement | null) => void
  dayLocked: boolean; onToday: () => void; quantityDraftOpen: boolean
  day: string; version: string; routineVersion: string; waitingForMark: boolean
}) {
  const [open, setOpen] = useState(false)
  const [days, setDays] = useState<ActivityPeriod>(7)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result | null>(null)
  const key = `${version}/${days}/${attempt}`
  const returnDisabled = dayLocked || waitingForMark || quantityDraftOpen
  const start = activityStart(day, days)
  const current = result?.key === key ? result : null
  const lastWalkDay = current?.data?.last_walk_day
  const showLastWalk = current?.data && current.data.walk_days > 0 && start !== null
    && typeof lastWalkDay === 'string' && start <= lastWalkDay && lastWalkDay <= day
    && activityStart(lastWalkDay, 7) !== null

  useEffect(() => {
    if (!open || waitingForMark) return
    const controller = new AbortController()
    async function read() {
      try {
        const query = new URLSearchParams({ end: day, days: String(days) })
        const response = await privateFetch(`/api/activity/walk/summary?${query}`, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data: Summary = await response.json()
        if (start === null || data.end !== day || data.start !== start
          || !Number.isInteger(data.walk_days) || data.walk_days < 0
          || data.walk_days > activityDayCount(start, day)) throw new Error()
        if (!controller.signal.aborted) setResult({ key, data })
      } catch {
        if (!controller.signal.aborted) setResult({ key, data: null })
      }
    }
    void read()
    return () => controller.abort()
  }, [open, day, days, key, start, waitingForMark])

  return <section className="walk-week" aria-label="Сводка активности">
    <button type="button" aria-expanded={open} aria-controls="walk-week-content" onClick={() => {
      if (!open) setAttempt(value => value + 1)
      setOpen(!open)
    }}>Сводка активности</button>
    <div id="walk-week-content" hidden={!open}>
      {open && <>
        <div className="habit-mark-actions" role="group" aria-label="Период активности">
          {activityPeriods.map(period => <button key={period} type="button" aria-pressed={days === period}
            onClick={() => {
              if (period === days) return
              setDays(period)
              setAttempt(value => value + 1)
            }}>{period} дней</button>)}
          <button type="button" className="secondary" aria-disabled={returnDisabled}
            aria-describedby={quantityDraftOpen ? 'activity-today-quantity-draft' : undefined} onClick={() => {
              if (!returnDisabled) onToday()
            }}>Сегодня по Москве</button>
        </div>
        {quantityDraftOpen && <p className="muted" id="activity-today-quantity-draft">
          Чтобы сменить день, завершите исправление или отмените действие с количеством.
        </p>}
        {start !== null && <ActivitySummaryRange start={start} end={day} />}
        <div role="group" aria-label="Итоги прогулок">
          {waitingForMark ? <p role="status">Сводка обновится после подтверждения отметки.</p>
            : !current ? <p role="status">Загружаем сводку прогулок…</p>
            : !current.data ? <>
              <p role="alert" className="error">Не удалось загрузить сводку прогулок.</p>
              <button type="button" onClick={() => setAttempt(value => value + 1)}>Повторить загрузку сводки прогулок</button>
            </> : <>
              <p role="status">Дней с прогулкой: {current.data.walk_days}</p>
              {showLastWalk && <p className="muted">Последняя прогулка: {formatDate(lastWalkDay)}</p>}
            </>}
        </div>
        <RoutineWeek key={`${day}/${days}/${routineVersion}`} day={day} days={days} />
        <div ref={routineShortcutRef} />
      </>}
    </div>
  </section>
}
