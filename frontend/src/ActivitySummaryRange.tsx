import { earliestTrackingDay } from './trackingDate'

export const activityPeriods = [7, 30] as const
export type ActivityPeriod = typeof activityPeriods[number]

const calendarDayMs = 86_400_000
const firstDayMs = Date.parse(`${earliestTrackingDay}T00:00:00Z`)

export function activityStart(day: string, days: ActivityPeriod) {
  // Date-only Moscow labels advance in whole UTC days, independent of the device.
  const end = Date.parse(`${day}T00:00:00Z`)
  if (!Number.isFinite(end) || end < firstDayMs || new Date(end).toISOString().slice(0, 10) !== day) return null
  return new Date(Math.max(firstDayMs, end - (days - 1) * calendarDayMs)).toISOString().slice(0, 10)
}

export function activityDayCount(start: string, end: string) {
  return (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / calendarDayMs + 1
}

export function formatDate(day: string) {
  return day.split('-').reverse().join('.')
}

export function ActivitySummaryRange({ start, end }: { start: string; end: string }) {
  return <p className="muted habit-summary-range">
    Период по Москве: <time dateTime={start}>{formatDate(start)}</time>
    {' – '}<time dateTime={end}>{formatDate(end)}</time>
  </p>
}
