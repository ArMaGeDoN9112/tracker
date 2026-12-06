import { useEffect, useState, type MouseEvent } from 'react'
import { privateFetch } from './access'

type ReadingTotal = { day: string; total_pages: number; status: 'done' | 'not_done' | 'no_record' }
type State = { key: string; kind: 'error' } | { key: string; kind: 'ready'; data: ReadingTotal }

export function ReadingHabit({ day, refreshVersion, openBooks }: {
  day: string; refreshVersion: number; openBooks: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  const [result, setResult] = useState<State | null>(null)
  const [retry, setRetry] = useState(0)
  const key = `${day}/${refreshVersion}/${retry}`
  const current = result?.key === key ? result : null

  useEffect(() => {
    if (!day) return
    const controller = new AbortController()
    async function read() {
      try {
        const response = await privateFetch(`/api/reading?day=${encodeURIComponent(day)}`, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data: ReadingTotal = await response.json()
        if (data.day !== day) throw new Error()
        if (!controller.signal.aborted) setResult({ key, kind: 'ready', data })
      } catch {
        if (!controller.signal.aborted) setResult({ key, kind: 'error' })
      }
    }
    void read()
    return () => controller.abort()
  }, [day, key])

  return <section className="reading-habit" aria-labelledby="reading-habit-heading">
    <h3 id="reading-habit-heading">Чтение</h3>
    {!current && <p role="status">Загружаем итог чтения…</p>}
    {current?.kind === 'error' && <>
      <p className="error" role="alert">Не удалось загрузить итог чтения.</p>
      <button type="button" onClick={() => setRetry(value => value + 1)}>Повторить загрузку итога чтения</button>
    </>}
    {current?.kind === 'ready' && <p role="status">
      {current.data.status === 'done'
        ? `Выполнено · ${current.data.total_pages.toLocaleString('ru-RU')} стр.`
        : current.data.status === 'not_done' ? 'Не выполнено' : 'Нет записи'}
    </p>}
    <a className="panel-link" href="?section=books" onClick={openBooks}>Открыть книги</a>
  </section>
}
