import { useEffect, useState } from 'react'
import { privateFetch } from './access'
import { ActivitySummaryRange, activityStart, type ActivityPeriod } from './ActivitySummaryRange'

type Summary = {
  start: string
  end: string
  completions: number
  completions_with_minutes: number
  total_minutes: number | null
}

type Result = { state: 'loading' | 'error' } | { state: 'ready'; data: Summary }

export function RoutineWeek({ day, days }: { day: string; days: ActivityPeriod }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result>({ state: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    async function read() {
      try {
        const response = await privateFetch(
          `/api/activity/routine-completions/summary?days=${days}&end=${encodeURIComponent(day)}`,
          { signal: controller.signal },
        )
        if (!response.ok) throw new Error()
        const data: Summary = await response.json()
        const { completions, completions_with_minutes: recorded, total_minutes: minutes } = data
        if (data.end !== day || data.start !== activityStart(day, days)
          || !Number.isSafeInteger(completions) || completions < 0
          || !Number.isSafeInteger(recorded) || recorded < 0 || recorded > completions
          || (recorded === 0 ? minutes !== null
            : minutes === null || !Number.isSafeInteger(minutes) || minutes < recorded || minutes > recorded * 1440)) {
          throw new Error()
        }
        if (!controller.signal.aborted) setResult({ state: 'ready', data })
      } catch {
        if (!controller.signal.aborted) setResult({ state: 'error' })
      }
    }
    void read()
    return () => controller.abort()
  }, [day, days, attempt])

  return <div role="group" aria-label="Итоги комплексов">
    {result.state === 'loading' && <p role="status">Загружаем сводку комплексов…</p>}
    {result.state === 'error' && <>
      <p role="alert" className="error">Не удалось загрузить сводку комплексов.</p>
      <button type="button" onClick={() => {
        setResult({ state: 'loading' })
        setAttempt(value => value + 1)
      }}>Повторить загрузку сводки комплексов</button>
    </>}
    {result.state === 'ready' && <>
      <ActivitySummaryRange start={result.data.start} end={result.data.end} />
      <div role="status">
        <p>Выполнено комплексов: {result.data.completions}</p>
        {result.data.completions > 0 && <p>{result.data.total_minutes === null
          ? 'Длительность не указана'
          : `Записано: ${result.data.total_minutes} мин (для ${result.data.completions_with_minutes} из ${result.data.completions} выполнений)`}</p>}
      </div>
    </>}
  </div>
}
