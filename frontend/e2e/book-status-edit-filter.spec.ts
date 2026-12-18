import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('updates the visible count only after saving a book out of the selected status filter', async ({ page }, info) => {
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
  const create = async (path: string, data: object) => {
    const response = await page.request.post(path, { headers, data: { operation_id: randomUUID(), ...data } })
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const marker = randomUUID()
  const moving = `Сборник ${marker}`
  const staying = `Роман ${marker}`
  const author = 'Тестовый автор'
  const first = await create('/api/books', { title: moving, author, status: 'reading', total_pages: 100 })
  const second = await create('/api/books', { title: staying, author, status: 'reading' })
  const day = info.project.name === 'phone' ? '1918-10-19' : '1917-10-17'
  await create('/api/reading', { book_id: first, day, pages: 8 })
  await create('/api/reading', { book_id: second, day, pages: 15 })
  const read = async (path: string) => {
    const response = await page.request.get(path)
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const history = await read(`/api/reading?day=${day}`)
  expect(history.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ book_id: first, pages: 8 }),
    expect.objectContaining({ book_id: second, pages: 15 }),
  ]))
  type Book = { id: string; status: string; revision: number }
  const books = await read('/api/books') as Book[]
  const beforeFirst = books.find(book => book.id === first)!
  const beforeSecond = books.find(book => book.id === second)!
  const total = books.length.toLocaleString('ru-RU')

  await page.reload()
  const search = catalogue.getByRole('searchbox', { name: 'Поиск по названию или автору', exact: true })
  const filter = catalogue.getByLabel('Фильтр по статусу', { exact: true })
  const count = catalogue.getByRole('status').getByText(/^Показано книг:/)
  const titles = catalogue.getByRole('list', { name: 'Список книг', exact: true }).locator('strong')
  await search.fill(marker)
  await filter.selectOption('reading')
  await expect(titles.filter({ hasText: moving })).toHaveCount(1)
  await expect(titles.filter({ hasText: staying })).toHaveCount(1)
  await expect(count).toHaveText(`Показано книг: 2 из ${total}.`)
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/(books|reading)(\/|$)/.test(path) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${path}`)
    }
  })
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const statusPath = `/api/books/${first}/status`
  await page.route(`**${statusPath}`, async route => {
    await gate
    await route.continue()
  })
  await catalogue.getByRole('button', { name: `Изменить статус: ${moving}`, exact: true }).click()
  await catalogue.getByLabel('Новый статус', { exact: true }).selectOption('finished')
  const submit = catalogue.getByRole('button', { name: 'Сохранить статус', exact: true })
  try {
    await submit.click()
    await expect.poll(() => writes).toEqual([`PUT ${statusPath}`])
    await expect(titles.filter({ hasText: moving })).toHaveCount(1)
    await expect(titles.filter({ hasText: staying })).toHaveCount(1)
    await expect(count).toHaveText(`Показано книг: 2 из ${total}.`)
  } finally { release() }
  await expect(catalogue.getByText('Статус книги сохранён.', { exact: true })).toBeVisible()
  await expect(filter).toHaveValue('reading')
  await expect(search).toHaveValue(marker)
  await expect(titles).toHaveText([staying])
  await expect(count).toHaveText(`Показано книг: 1 из ${total}.`)
  await filter.selectOption('finished')
  await expect(titles).toHaveText([moving])
  await expect(count).toHaveText(`Показано книг: 1 из ${total}.`)
  const after = await read('/api/books') as Book[]
  expect(after.find(book => book.id === first)).toEqual({ ...beforeFirst, status: 'finished', revision: beforeFirst.revision + 1 })
  expect(after.find(book => book.id === second)).toEqual(beforeSecond)
  expect(await read(`/api/reading?day=${day}`)).toEqual(history)
  expect(writes).toEqual([`PUT ${statusPath}`])
})
