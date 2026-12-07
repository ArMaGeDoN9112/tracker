export type TrackingDate = {
  // null means the current Moscow day, as resolved by the server.
  selected: string | null
  today: string
  onSelect: (day: string | null) => void
  onToday: (day: string) => void
}
