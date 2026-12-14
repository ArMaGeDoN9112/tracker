import type { Ref } from 'react'
import { adjacentDay, earliestTrackingDay } from './trackingDate'

type TrackingDayControlsProps = {
  inputRef?: Ref<HTMLInputElement>
  inputId: string
  label: string
  groupLabel: string
  day: string
  today: string
  locked: boolean
  onSelect: (day: string | null) => void
  onRefresh?: () => void
}

export function TrackingDayControls({ inputId, inputRef, label, groupLabel, day, today, locked, onSelect, onRefresh }: TrackingDayControlsProps) {
  const atToday = day >= today
  const yesterday = today > earliestTrackingDay ? adjacentDay(today, -1) : null
  const hintId = `${inputId}-future-hint`
  return <div className="habit-day" role="group" aria-label={groupLabel}>
    <label htmlFor={inputId}>{label}</label>
    <input ref={inputRef} id={inputId} type="date" min={earliestTrackingDay} max={today} value={day} disabled={locked}
      aria-describedby={atToday ? hintId : undefined}
      onChange={event => {
        if (event.currentTarget.validity.valid && event.currentTarget.value) onSelect(event.currentTarget.value)
      }} />
    <button type="button" aria-pressed={day === today} disabled={locked} onClick={() => onSelect(null)}>Сегодня</button>
    <button type="button" aria-pressed={day === yesterday} disabled={locked || yesterday === null}
      onClick={() => { if (yesterday) onSelect(yesterday) }}>Вчера</button>
    <button type="button" disabled={locked || day <= earliestTrackingDay}
      onClick={() => onSelect(adjacentDay(day, -1))}>Предыдущий день</button>
    <button type="button" disabled={locked || atToday}
      onClick={() => onSelect(adjacentDay(day, 1))}>Следующий день</button>
    {onRefresh && <button type="button" disabled={locked} onClick={onRefresh}>Обновить</button>}
    {atToday && <div id={hintId} className="tracking-day-hint muted">Будущие даты по Москве недоступны.</div>}
  </div>
}
