import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps the original author and reading history when only volume changes', async ({ page }, info) => {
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
  const title = `Проверка объёма ${randomUUID()}`
  const author = 'Автор исходной карточки'
  const created = await page.request.post('/api/books', { headers, data: {
    operation_id: randomUUID(), title, author, status: 'reading', total_pages: 100,
  } })
  expect(created.ok()).toBe(true)
  const id = (await created.json()).result_id as string
  const day = info.project.name === 'phone' ? '1916-10-19' : '1915-10-17'
  const saved = await page.request.post('/api/reading', { headers, data: {
    operation_id: randomUUID(), book_id: id, day, pages: 24,
  } })
  expect(saved.ok()).toBe(true)
  const readBook = async () => {
    const response = await page.request.get('/api/books')
    expect(response.ok()).toBe(true)
    return (await response.json()).find((book: { id: string }) => book.id === id)
  }
  const readHistory = async () => {
    const response = await page.request.get(`/api/reading?day=${day}`)
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const before = await readBook()
  const history = await readHistory()
  expect(before).toMatchObject({ title, author, total_pages: 100, status: 'reading' })
  expect(history.entries).toEqual(expect.arrayContaining([expect.objectContaining({ book_id: id, pages: 24 })]))
  await page.reload()
  const card = catalogue.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) })
  await expect(card.getByText('По объёму книги: 24 из 100 стр. (24%)', { exact: true })).toBeVisible()
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/(books|reading)(\/|$)/.test(path) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${path}`)
    }
  })
  await card.getByRole('button', { name: `Изменить карточку: ${title}`, exact: true }).click()
  const input = card.getByLabel('Автор книги', { exact: true })
  const volume = card.getByLabel('Страниц в книге (необязательно)', { exact: true })
  const submit = card.getByRole('button', { name: 'Сохранить карточку', exact: true })
  await expect(input).toHaveValue(author)
  await input.fill('')
  await volume.fill('120')
  await submit.click()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('')
  await expect(volume).toHaveValue('120')
  expect(await readBook()).toEqual(before)
  expect(writes).toEqual([])

  await input.fill(author)
  await submit.click()
  await expect(card.getByText('По объёму книги: 24 из 120 стр. (20%)', { exact: true })).toBeVisible()
  await page.reload()
  await expect(card.getByText(author, { exact: true })).toBeVisible()
  await expect(card.getByText('По объёму книги: 24 из 120 стр. (20%)', { exact: true })).toBeVisible()
  await expect(card.getByText(/Последнее чтение:/).locator('time')).toHaveAttribute('datetime', day)
  expect(await readBook()).toEqual({ ...before, total_pages: 120, revision: before.revision + 1 })
  expect(await readHistory()).toEqual(history)
  expect(writes).toEqual([`PUT /api/books/${id}/metadata`])
})
