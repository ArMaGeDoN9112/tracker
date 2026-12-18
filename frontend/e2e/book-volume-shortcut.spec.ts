import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('opens the exact book volume field from progress and cancels without writing', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const catalogue = page.getByRole('region', { name: 'Мои книги', exact: true })
  await expect(catalogue).toBeVisible()
  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token }
  const title = `Проверка перехода ${randomUUID()}`
  const day = info.project.name === 'phone' ? '1920-10-19' : '1919-10-17'
  async function createBook(author: string, pages: number | null) {
    const created = await page.request.post('/api/books', { headers, data: {
      operation_id: randomUUID(), title, author, status: 'reading', total_pages: null,
    } })
    expect(created.ok()).toBe(true)
    const id = (await created.json()).result_id as string
    if (pages !== null) {
      const reading = await page.request.post('/api/reading', { headers, data: {
        operation_id: randomUUID(), book_id: id, day, pages,
      } })
      expect(reading.ok()).toBe(true)
    }
    return id
  }
  const id = await createBook('Первый автор', 20)
  const otherId = await createBook('Второй автор', 13)
  const unreadId = await createBook('Третий автор', null)
  const bookRows = async () => {
    const response = await page.request.get('/api/books')
    expect(response.ok()).toBe(true)
    return (await response.json()).filter((book: { id: string }) => [id, otherId, unreadId].includes(book.id))
  }
  const readHistory = async () => {
    const response = await page.request.get(`/api/reading?day=${day}`)
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const before = await bookRows()
  const history = await readHistory()
  expect(before).toHaveLength(3)
  expect(history.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ book_id: id, pages: 20 }),
    expect.objectContaining({ book_id: otherId, pages: 13 }),
  ]))
  await page.reload()
  const card = (author: string) => catalogue.getByRole('listitem')
    .filter({ has: page.getByText(title, { exact: true }) })
    .filter({ has: page.getByText(author, { exact: true }) })
  const target = card('Первый автор')
  const other = card('Второй автор')
  const unread = card('Третий автор')
  const shortcutName = 'Указать объём книги:'
  const shortcut = target.getByRole('button', { name: `${shortcutName} ${title} · Первый автор`, exact: true })
  const volume = target.getByLabel('Страниц в книге (необязательно)', { exact: true })
  const otherShortcut = other.getByRole('button', { name: new RegExp(`^${shortcutName}`) })
  await expect(target.getByText('Прогресс не рассчитан: объём книги не указан.', { exact: true })).toBeVisible()
  await expect(otherShortcut).toBeEnabled()
  await expect(unread.getByText('Нет записей чтения', { exact: true })).toBeVisible()
  await expect(unread.getByRole('button', { name: new RegExp(`^${shortcutName}`) })).toHaveCount(0)

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/(books|reading)(\/|$)/.test(path) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${path}`)
    }
  })
  await shortcut.focus()
  await page.keyboard.press('Tab')
  await expect(target.getByRole('button', { name: /^К записи чтения:/ })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(shortcut).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(volume).toBeFocused()
  await expect(volume).toHaveValue('')
  await expect(target.getByLabel('Автор книги', { exact: true })).toHaveValue('Первый автор')
  await expect(otherShortcut).toBeDisabled()
  await expect(other.getByLabel('Страниц в книге (необязательно)', { exact: true })).toHaveCount(0)
  await volume.fill('80')
  await page.keyboard.press('Tab')
  await expect(target.getByRole('button', { name: 'Сохранить карточку', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(target.getByRole('button', { name: 'Отмена', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(shortcut).toBeFocused()
  expect(await bookRows()).toEqual(before)
  expect(await readHistory()).toEqual(history)
  expect(writes).toEqual([])

  await shortcut.click()
  await expect(volume).toBeFocused()
  await expect(volume).toHaveValue('')
  await volume.fill('80')
  await target.getByRole('button', { name: 'Сохранить карточку', exact: true }).click()
  await expect(target.getByText('По объёму книги: 20 из 80 стр. (25%)', { exact: true })).toBeVisible()
  await expect(shortcut).toHaveCount(0)
  await expect(otherShortcut).toBeEnabled()
  expect(await bookRows()).toEqual(before.map((book: { id: string; revision: number }) =>
    book.id === id ? { ...book, total_pages: 80, revision: book.revision + 1 } : book))
  expect(await readHistory()).toEqual(history)
  expect(writes).toEqual([`PUT /api/books/${id}/metadata`])
})
