import { useEffect, useState } from 'react'
import { privateFetch } from './access'
import { activityDayCount, activityStart, type ActivityPeriod } from './ActivitySummaryRange'

type Summary = {
  start: string
  end: string
  completions: number
  completions_with_minutes?: number
  total_minutes: number | null
}

type Result = { state: 'loading' | 'error' } | { state: 'ready'; data: Summary }

const dayPlural = new Intl.PluralRules('ru')
const dayForms = { one: 'день', few: 'дня' } as const

function periodLabel(data: Summary) {
  const count = activityDayCount(data.start, data.end)
  const form = dayPlural.select(count)
  return `за ${count} ${form === 'one' || form === 'few' ? dayForms[form] : 'дней'}`
}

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
        const start = activityStart(day, days)
        // An older response can still provide the sum without the number of records behind it.
        const maximumRecords = recorded ?? completions
        if (start === null || data.end !== day || data.start !== start
          || !Number.isSafeInteger(completions) || completions < 0
          || (recorded !== undefined && (!Number.isSafeInteger(recorded) || recorded < 0 || recorded > completions))
          || (minutes === null ? recorded !== undefined && recorded !== 0
            : !Number.isSafeInteger(minutes) || minutes < (recorded || 1) || minutes > maximumRecords * 1440)) {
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
      <h4 className="routine-week-heading">Итоги комплексов {periodLabel(result.data)}</h4>
      <div role="status">
        <p>Выполнено комплексов: {result.data.completions}</p>
        {result.data.completions > 0 && <p>{result.data.total_minutes === null
          ? 'Длительность не указана'
          : result.data.completions_with_minutes === undefined
            ? `Записано: ${result.data.total_minutes} мин`
            : `Записано: ${result.data.total_minutes} мин (для ${result.data.completions_with_minutes} из ${result.data.completions} выполнений)`}</p>}
      </div>
    </>}
  </div>
}
