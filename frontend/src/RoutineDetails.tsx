import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { privateFetch } from './access'
import { RoutineHistory } from './RoutineHistory'
import { RoutineSnapshot, parseRoutineSnapshot, type RoutineSnapshotData } from './RoutineSnapshot'

type MarkInput = { operation_id: string; routine_id: string; day: string; habit_id?: string }
type CancelInput = { operation_id: string; completion_id: string; expected_revision: number }
type Write = { action: 'complete_routine'; day: string; body: MarkInput }
  | { action: 'cancel_routine_completion'; day: string; body: CancelInput }
  | { action: 'update_routine_completion_minutes'; day: string; completionId: string; body: MinutesInput }
type MinutesInput = { operation_id: string; expected_revision: number; minutes: number | null }
const minCompletionMinutes = 1
const maxCompletionMinutes = 1440
const completionMinutesRange = `от ${minCompletionMinutes} до ${maxCompletionMinutes}`

type Completion = { id: string; revision: number; minutes: number | null; habitId: string | null | undefined; snapshot: RoutineSnapshotData | null }

function CompletionSnapshot({ snapshot, currentName }: { snapshot: RoutineSnapshotData | null; currentName: string }) {
  return <details>
    <summary>Состав на момент выполнения</summary>
    <RoutineSnapshot snapshot={snapshot} currentName={currentName} />
  </details>
}
export type RoutineHabitChoices =
  | {state: 'loading' | 'error'}
  | {state: 'ready'; options: {id: string; label: string}[]}

export type RoutineHabits = {
  choices: RoutineHabitChoices
  labelsById: ReadonlyMap<string, string>
}

function HabitLink({ habitId, labelsById, confirming = false }: {
  habitId: Completion['habitId']
  labelsById: RoutineHabits['labelsById']
  confirming?: boolean
}) {
  if (habitId === null) return null
  if (habitId === undefined) return <p className="muted">{confirming
    ? 'Не удалось проверить, затронет ли снятие привычку.'
    : 'Не удалось проверить связь с привычкой.'}</p>
  const label = labelsById.get(habitId)
  return confirming
    ? <p>{label ? <>Также будет снята отметка привычки <strong>{label}</strong>.</>
      : 'Связанная отметка привычки тоже будет снята; название недоступно.'}</p>
    : <p>Связанная привычка: {label ? <strong>{label}</strong> : 'название недоступно'}</p>
}

type HabitPick = { id: string; needsChoice: boolean }
const emptyHabitPick: HabitPick = {id: '', needsChoice: false}

function RoutineHabitPicker({choices, pick, onPick, onSave}: {
  choices: RoutineHabitChoices
  pick: HabitPick
  onPick: (pick: HabitPick) => void
  onSave: (habitId: string) => void
}) {
  // Reopen a same-day draft after the completion check remounts this picker.
  const [restoreOpen] = useState(pick.id !== '' || pick.needsChoice)
  const missing = choices.state === 'ready' && pick.id !== ''
    && !choices.options.some(item => item.id === pick.id)
  const selected = choices.state === 'ready' && !missing ? pick.id : ''
  const needsChoice = choices.state === 'ready' && (missing || pick.needsChoice)
  useEffect(() => {
    if (missing) onPick({id: '', needsChoice: true})
  }, [missing, onPick])
  return <details open={restoreOpen} onToggle={event => {
    if (!event.currentTarget.open) onPick(emptyHabitPick)
  }}>
    <summary>Привычки для связи с комплексом</summary>
    <div role="status" className="muted">
      {needsChoice && <p>Выбранная привычка больше недоступна на этот день. Выберите другую, если она есть.</p>}
    </div>
    {choices.state === 'error' ? <p>Не удалось загрузить доступные привычки. Обновите день, чтобы повторить.</p>
      : choices.state !== 'ready' ? <p>Проверяем привычки за выбранный день…</p>
      : choices.options.length === 0 ? <p>Нет доступных привычек с отметкой за выбранный день.</p>
      : <form onSubmit={event => {
        event.preventDefault()
        if (selected) onSave(selected)
      }}>
        <label>Доступная привычка
          <select style={{maxWidth: '100%'}} value={selected}
            onChange={event => onPick({id: event.currentTarget.value, needsChoice: false})}>
            <option value="">Не выбрана</option>
            {choices.options.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <button type="submit" className="secondary" disabled={!selected}>Отметить комплекс и привычку</button>
      </form>}
    <p className="muted">Быстрая отметка не связывает привычку.</p>
  </details>
}
type MinutesDraft = { key: string; value: string }
const completionPath = '/api/activity/routine-completions'
const labels = {
  complete_routine: {
    saving: 'Сохраняем отметку комплекса', retry: 'Повторить отметку комплекса',
    uncertain: 'Не удалось подтвердить отметку. Повторите тот же запрос.',
    rejected: 'Отметка не сохранена. Проверьте дату и попробуйте ещё раз.',
  },
  cancel_routine_completion: {
    saving: 'Снимаем отметку комплекса', retry: 'Повторить снятие отметки комплекса',
    uncertain: 'Не удалось подтвердить снятие. Повторите тот же запрос.',
    rejected: 'Отметка не снята. Попробуйте ещё раз.',
  },
  update_routine_completion_minutes: {
    saving: 'Сохраняем минуты комплекса', retry: 'Повторить сохранение минут',
    uncertain: 'Не удалось подтвердить сохранение минут. Повторите тот же запрос.',
    rejected: 'Минуты не сохранены. Попробуйте ещё раз.',
  },
} satisfies Record<Write['action'], {saving: string; retry: string; uncertain: string; rejected: string}>
type ReadResult = { key: string } & (
  { state: 'marked'; completion: Completion } | { state: 'empty' | 'error' }
)

export type RoutineDayNavigation = { locked: boolean; select: (day: string) => boolean }

const exercisePlural = new Intl.PluralRules('ru')

function exerciseCountLabel(count: number) {
  const plural = exercisePlural.select(count)
  return `${count} ${plural === 'one' ? 'упражнение' : plural === 'few' ? 'упражнения' : 'упражнений'}`
}

export const routineSummaryId = (id: string) => `routine-card-summary-${id}`

export function RoutineDetails({ name, exerciseCount, historyVariant, routineId, day, refreshVersion, csrfToken, onCompletionChanged, onEditActivity, onOpenChange, hiddenAfterCompletionEdit, onFocusSearch, routineHabits, dayNavigation, children }: {
  routineHabits: RoutineHabits
  dayNavigation: RoutineDayNavigation
  name: string
  exerciseCount: number
  historyVariant?: string
  routineId: string
  day: string
  refreshVersion: number
  csrfToken: () => Promise<string>
  onCompletionChanged: (refreshHabits: boolean) => void
  onEditActivity: (routineId: string, active: boolean) => void
  onOpenChange: (routineId: string, open: boolean) => void
  hiddenAfterCompletionEdit: boolean
  onFocusSearch: () => void
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [read, setRead] = useState<ReadResult | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [pending, setPending] = useState<Write | null>(null)
  const [saving, setSaving] = useState<Write | null>(null)
  const [error, setError] = useState<{day: string; text: string} | null>(null)
  const [habitPick, setHabitPick] = useState(emptyHabitPick)
  const [confirmKey, setConfirmKey] = useState<string | null>(null)
  const [draft, setDraft] = useState<MinutesDraft | null>(null)
  const details = useRef<HTMLDetailsElement>(null)
  const summary = useRef<HTMLElement>(null)
  const wasUnfinished = useRef(false)
  const field = useRef<HTMLInputElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const restoreEditFocus = useRef(false)
  const busy = useRef(false)
  const removeButton = useRef<HTMLButtonElement>(null)
  const keepButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const key = `${routineId}/${day}/${refreshVersion}/${attempt}`
  const current = open && read?.key === key ? read : null
  const confirming = current?.state === 'marked' && confirmKey === key

  const editing = current?.state === 'marked' && draft?.key === key
  const editorVisible = editing && !pending && !saving
  const unfinished = Boolean(editing || confirming || pending || saving)

  useEffect(() => { setConfirmKey(null); setDraft(null) }, [key])
  useEffect(() => { setHabitPick(emptyHabitPick) }, [day, open])
  useEffect(() => {
    if (!open) return
    onOpenChange(routineId, true)
    return () => onOpenChange(routineId, false)
  }, [open, onOpenChange, routineId])
  useLayoutEffect(() => {
    if (editorVisible) field.current?.focus()
    else if (restoreEditFocus.current) {
      restoreEditFocus.current = false
      editButton.current?.focus()
    }
  }, [editorVisible])
  useLayoutEffect(() => {
    if (confirming) keepButton.current?.focus()
    else if (restoreFocus.current) {
      restoreFocus.current = false
      removeButton.current?.focus()
    }
  }, [confirming])
  useLayoutEffect(() => {
    // Restore the existing button focus first, then move it out before the parent hides the card.
    if (wasUnfinished.current && !unfinished && hiddenAfterCompletionEdit
      && details.current?.contains(document.activeElement)) onFocusSearch()
    wasUnfinished.current = unfinished
    onEditActivity(routineId, unfinished)
  }, [onEditActivity, onFocusSearch, routineId, unfinished, hiddenAfterCompletionEdit])

  useEffect(() => {
    if (!open || !day) return
    const controller = new AbortController()
    async function load() {
      try {
        const response = await privateFetch(
          `/api/activity/routines/${encodeURIComponent(routineId)}/completion?day=${encodeURIComponent(day)}`,
          {signal: controller.signal},
        )
        if (!response.ok) throw new Error()
        const data = await response.json()
        const record = data?.completion
        if (data?.day !== day || data.routine_id !== routineId || (record !== null
          && (typeof record?.id !== 'string' || !record.id
            || !Number.isSafeInteger(record.revision) || record.revision < 1
            || (record.minutes !== null && (!Number.isInteger(record.minutes)
              || record.minutes < minCompletionMinutes || record.minutes > maxCompletionMinutes))))) throw new Error()
        if (!controller.signal.aborted) setRead(record === null ? {key, state: 'empty'}
          : {key, state: 'marked', completion: {
            id: record.id, revision: record.revision, minutes: record.minutes,
            habitId: record.habit_id === null ? null
              : typeof record.habit_id === 'string' && record.habit_id.trim() !== '' ? record.habit_id : undefined,
            snapshot: parseRoutineSnapshot(record.snapshot, routineId),
          }})
      } catch {
        if (!controller.signal.aborted) setRead({key, state: 'error'})
      }
    }
    void load()
    return () => controller.abort()
  }, [open, day, routineId, key])

  async function send(input: Write) {
    if (busy.current) return
    busy.current = true
    setHabitPick(emptyHabitPick)
    // Keep focus on a surviving element while the activated control is replaced by a saving status.
    if (hiddenAfterCompletionEdit && details.current?.contains(document.activeElement)) summary.current?.focus()
    setSaving(input)
    setConfirmKey(null)
    setError(null)
    let uncertain = pending !== null
    let sent = false
    let refreshHabits = false
    const cancel = input.action === 'cancel_routine_completion'
    const minutes = input.action === 'update_routine_completion_minutes'
    const linked = input.action === 'complete_routine' && input.body.habit_id !== undefined
    const endpoint = minutes ? `${completionPath}/${encodeURIComponent(input.completionId)}/minutes`
      : cancel ? `${completionPath}/cancel` : completionPath
    try {
      const csrf = await csrfToken()
      uncertain = true
      sent = true
      const response = await privateFetch(endpoint, {
        method: minutes ? 'PUT' : 'POST',
        headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
        body: JSON.stringify(input.body),
      })
      if (response.ok) {
        const receipt = await response.json()
        if (receipt?.operation_id !== input.body.operation_id || receipt.action !== input.action
          || typeof receipt.result_id !== 'string' || !receipt.result_id
          || (input.action !== 'complete_routine' && (receipt.result_id !== (
            input.action === 'cancel_routine_completion' ? input.body.completion_id : input.completionId)
            || receipt.revision !== input.body.expected_revision + 1))) throw new Error()
        refreshHabits = cancel || linked
      } else if (response.status === 409 || ((cancel || minutes) && response.status === 404)) {
        const conflict = await response.json()
        if (cancel || minutes) {
          refreshHabits = true
          setError({day: input.day, text: 'Отметка уже изменилась. Проверьте обновлённое состояние.'})
        } else if (linked) {
          refreshHabits = true
          const text = conflict?.code === 'routine_habit_day_occupied'
            ? 'У этой привычки уже есть отметка. Она не изменена.'
            : conflict?.code === 'routine_already_completed'
              ? 'Комплекс уже отмечен. Выбранная привычка не изменена.'
              : 'Связанная отметка не сохранена. Проверьте обновлённое состояние.'
          setError({day: input.day, text})
        } else if (conflict?.code !== 'routine_already_completed') {
          setError({day: input.day, text: 'Не удалось сохранить отметку. Проверьте обновлённое состояние.'})
        }
      } else if (!pending && [400, 403, 404, 422].includes(response.status)) {
        setError({day: input.day, text: labels[input.action].rejected})
        if (minutes) {
          uncertain = false
          return
        }
      } else {
        throw new Error()
      }
      uncertain = false
      // A receipt confirms the operation, not the current day or whether the record still exists.
      setAttempt(n => n + 1)
    } catch {
      setError({day: input.day, text: uncertain ? labels[input.action].uncertain
        : 'Не удалось подключиться. Попробуйте ещё раз.'})
    } finally {
      setPending(uncertain ? input : null)
      setSaving(null)
      busy.current = false
      if (sent) onCompletionChanged(refreshHabits)
    }
  }

  function saveMinutes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current || !editing) return
    const raw = draft.value.trim()
    const value = raw === '' ? null : Number(raw)
    if (value !== null && (!/^\d+$/.test(raw) || value < minCompletionMinutes || value > maxCompletionMinutes)) {
      setError({day, text: `Укажите целое число ${completionMinutesRange} или оставьте поле пустым.`})
      field.current?.focus()
      return
    }
    void send({action:'update_routine_completion_minutes', day, completionId: current.completion.id,
      body:{operation_id: crypto.randomUUID(), expected_revision: current.completion.revision, minutes: value}})
  }

  return <details ref={details} onToggle={event => {
    if (event.target !== event.currentTarget) return
    const next = event.currentTarget.open
    if (next && !open) setAttempt(n => n + 1)
    if (!next) { setConfirmKey(null); setDraft(null) }
    setOpen(next)
  }}><summary id={routineSummaryId(routineId)} ref={summary}><span>{name}</span>{' '}
      <small className="muted">{exerciseCountLabel(exerciseCount)}</small>
    </summary>
    {day && <div>
      {saving ? <p role="status">
        {saving.action === 'complete_routine' && saving.body.habit_id
          ? 'Сохраняем отметку комплекса и привычки' : labels[saving.action].saving}
        {saving.day !== day ? ` за ${saving.day}` : ''}…
      </p> : !pending && <>
        {!current && <p role="status">Загружаем отметку комплекса…</p>}
        {current?.state === 'marked' && <>
          <p role="status">Комплекс выполнен</p>
          <p>{current.completion.minutes === null ? 'Длительность не указана'
            : `Длительность: ${current.completion.minutes} мин`}</p>
          <HabitLink habitId={current.completion.habitId} labelsById={routineHabits.labelsById} />
          <CompletionSnapshot key={`${day}/${current.completion.id}`} snapshot={current.completion.snapshot} currentName={name} />
        </>}
        {current?.state === 'error' && <>
          <p role="alert" className="error">Не удалось загрузить отметку комплекса.</p>
          <button type="button" className="secondary" onClick={() => {
            setError(null)
            setAttempt(n => n + 1)
          }}>Повторить загрузку отметки комплекса</button>
        </>}
      </>}
      {(pending || error?.day === day) && error && <p role="alert" className="error">{error.text}</p>}
      {pending
        ? <button type="button" disabled={saving !== null} onClick={() => void send(pending)}>
          {pending.action === 'complete_routine' && pending.body.habit_id
            ? 'Повторить отметку комплекса и привычки' : labels[pending.action].retry}
          {pending.day !== day ? ` за ${pending.day}` : ''}
        </button>
        : !saving && (current?.state === 'empty'
          ? <>
            <button type="button" onClick={() => void send({
              action: 'complete_routine', day,
              body: {operation_id: crypto.randomUUID(), routine_id: routineId, day},
            })}>Отметить выполнение комплекса</button>
            <RoutineHabitPicker key={day} choices={routineHabits.choices} pick={habitPick}
              onPick={setHabitPick} onSave={habit_id => void send({
              action: 'complete_routine', day,
              body: {operation_id: crypto.randomUUID(), routine_id: routineId, day, habit_id},
            })} />
          </>
          : current?.state === 'marked' && <>
            <button type="button" ref={editButton} className="secondary" hidden={confirming || editing}
              onClick={() => {
                setError(null)
                setDraft({key, value: current.completion.minutes?.toString() ?? ''})
              }}>{current.completion.minutes === null ? 'Добавить минуты' : 'Изменить минуты'}</button>
            {editing && <form aria-labelledby={`routine-minutes-heading-${routineId}`} onSubmit={saveMinutes}>
              <h5 id={`routine-minutes-heading-${routineId}`}>Минуты выполнения: {name}, за{' '}
                <time dateTime={day}>{day.split('-').reverse().join('.')}</time> по Москве
              </h5>
              <label>Минуты (необязательно)
                <input ref={field} inputMode="numeric" value={draft.value}
                  aria-describedby={`routine-minutes-hint-${routineId}`}
                  onChange={event => {
                    setDraft({key, value:event.currentTarget.value})
                    setError(null)
                  }} />
              </label>
              <p id={`routine-minutes-hint-${routineId}`} className="muted hint">
                Целое число {completionMinutesRange}. Оставьте поле пустым, чтобы не указывать длительность.
              </p>
              <button type="submit">Сохранить минуты</button>
              <button type="button" className="secondary" onClick={() => {
                restoreEditFocus.current = true
                setDraft(null)
                setError(null)
              }}>Отменить правку минут</button>
            </form>}
            <button type="button" ref={removeButton} className="secondary" hidden={confirming || editing}
              onClick={() => setConfirmKey(key)}>Снять отметку комплекса</button>
            {confirming && <div role="group" aria-label="Подтверждение снятия отметки комплекса"
              aria-describedby={`routine-remove-name-${routineId} routine-remove-day-${routineId}`}>
              <p id={`routine-remove-name-${routineId}`}>Комплекс: {name}</p>
              <p id={`routine-remove-day-${routineId}`}>Дата отметки по Москве:{' '}
                <time dateTime={day}>{day.split('-').reverse().join('.')}</time>
              </p>
              <HabitLink habitId={current.completion.habitId} labelsById={routineHabits.labelsById} confirming />
              <button type="button" ref={keepButton} className="secondary" onClick={() => {
                restoreFocus.current = true
                setConfirmKey(null)
              }}>Оставить отметку</button>
              <button type="button" onClick={() => void send({
                action: 'cancel_routine_completion', day,
                body: {operation_id: crypto.randomUUID(), completion_id: current.completion.id,
                  expected_revision: current.completion.revision},
              })}>Подтвердить снятие</button>
            </div>}
          </>)}
    </div>}
    {open && day && <RoutineHistory routineId={routineId} currentName={name} variant={historyVariant} day={day} version={`${refreshVersion}/${attempt}`}
      jumpLocked={dayNavigation.locked || unfinished} onJump={target => {
        if (dayNavigation.locked || unfinished || busy.current || !dayNavigation.select(target)) return
        summary.current?.focus({preventScroll:true})
        summary.current?.scrollIntoView({block:'center'})
      }} />}
    {children}
  </details>
}
