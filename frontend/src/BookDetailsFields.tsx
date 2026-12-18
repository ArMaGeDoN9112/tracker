import type { Ref } from 'react'

export type BookDetailsDraft = { title: string; author: string; pages: string }

export function BookDetailsFields({ draft, mode, onChange, titleRef, pagesRef }: {
  draft: BookDetailsDraft
  mode: 'create' | 'edit'
  titleRef?: Ref<HTMLInputElement>
  pagesRef?: Ref<HTMLInputElement>
  onChange: (field: keyof BookDetailsDraft, value: string) => void
}) {
  const editing = mode === 'edit'
  const prefix = editing ? 'edit-book' : 'book'
  return <>
    <label htmlFor={`${prefix}-title`}>{editing ? 'Название книги' : 'Название'}</label>
    <input id={`${prefix}-title`} ref={titleRef} required maxLength={200} value={draft.title}
      onChange={event => onChange('title', event.target.value)} />
    <label htmlFor={`${prefix}-author`}>{editing ? 'Автор книги' : 'Автор'}</label>
    <input id={`${prefix}-author`} required maxLength={200} value={draft.author}
      onChange={event => onChange('author', event.target.value)} />
    <label htmlFor={`${prefix}-pages`}>Страниц в книге (необязательно)</label>
    <input id={`${prefix}-pages`} ref={pagesRef} inputMode="numeric" maxLength={10} value={draft.pages}
      onChange={event => onChange('pages', event.target.value)} />
  </>
}
