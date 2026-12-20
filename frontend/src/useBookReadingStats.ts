import { useEffect, useState } from 'react'
import { privateFetch } from './access'

type BookStats = { book_id: string; pages: number; last_read_day: string; first_read_day?: string; reading_days?: number; reading_entries?: number }
type LoadState = { state: 'loading' | 'error' } | { state: 'ready'; byBook: ReadonlyMap<string, BookStats> }

export function useBookReadingStats(active: boolean) {
  const [load, setLoad] = useState<LoadState>({ state: 'loading' })
  const [version, setVersion] = useState(0)

  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    setLoad({ state: 'loading' })
    async function read() {
      try {
        const response = await privateFetch('/api/reading/book-stats', { signal: controller.signal })
        if (!response.ok) throw new Error()
        const stats: BookStats[] = await response.json()
        if (!controller.signal.aborted) {
          setLoad({ state: 'ready', byBook: new Map(stats.map(row => [row.book_id, row])) })
        }
      } catch {
        if (!controller.signal.aborted) setLoad({ state: 'error' })
      }
    }
    void read()
    return () => controller.abort()
  }, [active, version])

  return { load, refresh: () => { setLoad({ state: 'loading' }); setVersion(value => value + 1) } }
}
