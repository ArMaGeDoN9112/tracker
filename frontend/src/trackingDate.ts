export type TrackingDate = {
  // null means the current Moscow day, as resolved by the server.
  selected: string | null
  today: string
  onSelect: (day: string | null) => void
  onToday: (day: string) => void
}

export const earliestTrackingDay = '0001-01-01'

export function adjacentDay(day: string, offset: -1 | 1) {
  // Date-only Moscow labels are stepped as UTC calendar days, not local times.
  const cursor = new Date(`${day}T12:00:00Z`)
  cursor.setUTCDate(cursor.getUTCDate() + offset)
  return cursor.toISOString().slice(0, 10)
}
