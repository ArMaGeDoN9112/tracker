import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('sorts matching books by last reading day without bringing back an excluded status', async ({ page }, info) => {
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
  const marker = randomUUID()
  const older = `Альбом ${marker}`
  const newer = `Янтарь ${marker}`
  const excluded = `Море ${marker}`
  const author = 'Тестовый автор'
  const year = (info.project.name === 'phone' ? 1942 : 1941) + 2 * info.repeatEachIndex
  const fixtures = [
    { title: older, status: 'reading', day: `${year}-04-02` },
    { title: newer, status: 'reading', day: `${year}-04-04` },
    { title: excluded, status: 'finished', day: `${year}-04-06` },
  ]
  for (const { title, status, day } of fixtures) {
    const created = await page.request.post('/api/books', { headers, data: {
      operation_id: randomUUID(), title, status, author,
    } })
    expect(created.ok()).toBe(true)
    const book_id = (await created.json()).result_id as string
    const saved = await page.request.post('/api/reading', { headers, data: {
      operation_id: randomUUID(), book_id, day, pages: 8,
    } })
    expect(saved.ok()).toBe(true)
  }

  await page.reload()
  const search = catalogue.getByRole('searchbox', { name: 'Поиск по названию или автору', exact: true })
  const filter = catalogue.getByLabel('Фильтр по статусу', { exact: true })
  const sort = catalogue.getByLabel('Порядок книг', { exact: true })
  const titles = catalogue.getByRole('list', { name: 'Список книг', exact: true }).locator('li > strong')
  const count = catalogue.getByRole('status').getByText(/^Показано книг:/)
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/(books|reading)(\/|$)/.test(path) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${path}`)
    }
  })
  await search.fill(marker)
  await sort.selectOption('title')
  await filter.selectOption('reading')
  await expect(titles).toHaveText([older, newer])

  await sort.selectOption({ label: 'Недавно читали' })
  await expect(titles).toHaveText([newer, older])
  await expect(filter).toHaveValue('reading')
  await expect(search).toHaveValue(marker)
  await expect(count).toHaveText(/^Показано книг: 2 из /)
  await filter.selectOption('finished')
  await expect(sort).toHaveValue('recent')
  await expect(titles).toHaveText([excluded])
  await expect(count).toHaveText(/^Показано книг: 1 из /)
  await filter.selectOption('all')
  await expect(titles).toHaveText([excluded, newer, older])
  await expect(count).toHaveText(/^Показано книг: 3 из /)
  await filter.selectOption('reading')
  await expect(titles).toHaveText([newer, older])
  expect(writes).toEqual([])
})
