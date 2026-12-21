import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('clearing book volume keeps pages just logged on the narrow screen', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const catalogue = page.getByRole('region', { name: 'Мои книги', exact: true })
  await expect(catalogue).toBeVisible()

  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token }
  const title = `Читаемая книга ${randomUUID()}`
  const author = 'Тестовый автор'
  const created = await page.request.post('/api/books', { headers, data: {
    operation_id: randomUUID(), title, author, status: 'reading', total_pages: 100,
  } })
  expect(created.ok()).toBe(true)
  const id = (await created.json()).result_id as string
  const year = (info.project.name === 'phone' ? 1932 : 1931) + 2 * info.repeatEachIndex
  const day = `${year}-02-13`
  const read = async (path: string) => {
    const response = await page.request.get(path)
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const book = async () => (await read('/api/books')).find((entry: { id: string }) => entry.id === id)
  const history = () => read(`/api/reading?day=${day}`)
  const before = await book()
  expect(before).toMatchObject({ title, author, status: 'reading', total_pages: 100 })

  await page.reload()
  const journal = page.getByRole('region', { name: 'Записать чтение', exact: true })
  const card = catalogue.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) })
  const writes: { method: string; path: string; body: unknown }[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    const method = request.method()
    if (/^\/api\/(books|reading)(\/|$)/.test(path) && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      writes.push({ path, method, body: request.postDataJSON() })
    }
  })
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  await date.fill(day)
  await journal.getByLabel('Книга', { exact: true }).selectOption(id)
  await journal.getByLabel('Прочитано страниц').fill('24')
  await journal.getByRole('button', { name: 'Записать страницы', exact: true }).click()
  await expect(journal.getByText('Страницы записаны.', { exact: true })).toBeVisible()
  await expect(card.getByText('По объёму книги: 24 из 100 стр. (24%)', { exact: true })).toBeVisible()
  const recorded = await history()
  expect(recorded.entries.filter((entry: { book_id: string }) => entry.book_id === id)).toEqual([
    expect.objectContaining({ book_id: id, pages: 24 }),
  ])

  await card.getByRole('button', { name: `Изменить карточку: ${title}`, exact: true }).click()
  const input = card.getByLabel('Страниц в книге (необязательно)', { exact: true })
  await expect(input).toHaveValue('100')
  await input.fill('')
  await card.getByRole('button', { name: 'Сохранить карточку', exact: true }).click()
  await expect(card.getByText('Прогресс не рассчитан: объём книги не указан.', { exact: true })).toBeVisible()
  await expect(date).toHaveValue(day)
  await page.reload()
  await expect(card.getByText('Прогресс не рассчитан: объём книги не указан.', { exact: true })).toBeVisible()
  await expect(card.getByText(/^По объёму книги:/)).toHaveCount(0)
  await expect(card.getByText(/^Записано: 24 стр\./)).toBeVisible()
  await expect(card.getByText(/Последнее чтение:/).locator('time')).toHaveAttribute('datetime', day)
  await date.fill(day)
  await expect(journal.getByRole('list', { name: 'Страницы по книгам' })
    .getByText(`${title} · ${author}: 24 стр.`, { exact: true })).toBeVisible()

  expect(await book()).toEqual({ ...before, total_pages: null, revision: before.revision + 1 })
  expect(await history()).toEqual(recorded)
  expect(writes).toEqual([
    { method: 'POST', path: '/api/reading', body: expect.objectContaining({ book_id: id, day, pages: 24 }) },
    { method: 'PUT', path: `/api/books/${id}/metadata`, body: expect.objectContaining({ total_pages: null }) },
  ])
})
