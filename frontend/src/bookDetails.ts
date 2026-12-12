export const bookStatuses = {
  want_to_read: 'Хочу прочитать',
  reading: 'Читаю',
  finished: 'Прочитана',
  paused: 'Отложена',
} as const

export type BookStatus = keyof typeof bookStatuses
export type BookDetails = { title: string; author: string; status: BookStatus; total_pages: number | null }

export const bookSearchKey = (text: string) => text.normalize('NFC').trim().toLowerCase()
