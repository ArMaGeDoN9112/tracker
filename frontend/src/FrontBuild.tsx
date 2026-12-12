import { useEffect, useRef, useState } from 'react'

type CopyStatus = 'idle' | 'copying' | 'copied' | 'manual'

export function FrontBuild({ sha }: { sha: string }) {
  const [status, setStatus] = useState<CopyStatus>('idle')
  const button = useRef<HTMLButtonElement>(null)
  const manual = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (status === 'manual' && document.activeElement === button.current) manual.current?.focus()
  }, [status])

  async function copy() {
    if (!sha || status === 'copying') return
    setStatus('copying')
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(sha)
      setStatus('copied')
    } catch {
      setStatus('manual')
    }
  }

  return <section aria-labelledby="front-build-title" className="front-build">
    <span className="eyebrow">TRACKER</span>
    <h3 id="front-build-title">Версия интерфейса</h3>
    <p>Сборка: {sha ? <code>{sha}</code> : 'неизвестна'}</p>
    {sha && <>
      <button ref={button} type="button" className="secondary" aria-disabled={status === 'copying'}
        onClick={() => void copy()}>Скопировать SHA сборки</button>
      <p role="status">{status === 'copied' ? 'SHA сборки скопирован.' : status === 'manual'
        ? 'Не удалось скопировать автоматически. Скопируйте SHA из поля вручную.' : ''}</p>
      {status === 'manual' && <label>SHA сборки
        <input ref={manual} value={sha} readOnly onFocus={event => event.currentTarget.select()} />
      </label>}
    </>}
  </section>
}
