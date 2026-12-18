type ExerciseKind = 'repetitions' | 'time' | 'check'
type SnapshotItem = { name: string; kind: ExerciseKind; planned_count: number | null }

export type RoutineSnapshotData = { name: string | null; items: SnapshotItem[] }

const snapshotLabels: Record<ExerciseKind, { kind: string; unit: string }> = {
  repetitions: { kind: 'Повторения', unit: 'повт.' },
  time: { kind: 'Время', unit: 'сек' },
  check: { kind: 'Отметка', unit: '' },
}

function isSnapshotItem(value: unknown): value is SnapshotItem {
  if (typeof value !== 'object' || value === null
    || !('name' in value) || typeof value.name !== 'string' || value.name.trim() === ''
    || !('kind' in value) || (value.kind !== 'repetitions' && value.kind !== 'time' && value.kind !== 'check')
    || !('planned_count' in value)) return false
  const plan = value.planned_count
  return plan === null || (value.kind !== 'check' && typeof plan === 'number'
    && Number.isSafeInteger(plan) && plan >= 1 && plan <= 1_000_000)
}

export function parseRoutineSnapshot(value: unknown, routineId: string): RoutineSnapshotData | null {
  if (typeof value !== 'object' || value === null || !('routine_id' in value) || value.routine_id !== routineId
    || !('items' in value) || !Array.isArray(value.items) || value.items.length < 1 || value.items.length > 100
    || !value.items.every(isSnapshotItem)) return null
  const name = 'name' in value && typeof value.name === 'string' && value.name.trim() !== ''
    ? value.name : null
  return { name, items: value.items }
}

export function RoutineSnapshot({ snapshot, currentName }: { snapshot: RoutineSnapshotData | null; currentName: string }) {
  if (snapshot === null) return <p className="muted">Сохранённый состав недоступен.</p>
  return <>
    {snapshot.name !== null && snapshot.name !== currentName &&
      <p>Название на момент выполнения: <strong>{snapshot.name}</strong></p>}
    <ol aria-label="Состав на момент выполнения">{snapshot.items.map((item, index) => {
      const label = snapshotLabels[item.kind]
      const planLabel = item.planned_count === null ? label.kind
        : item.kind === 'time' ? `Плановое время: ${item.planned_count} сек`
        : `${label.kind} · План: ${item.planned_count} ${label.unit}`
      return <li key={index}>
        <span>{item.name}</span>
        <span className="muted"> · {planLabel}</span>
      </li>
    })}</ol>
  </>
}
