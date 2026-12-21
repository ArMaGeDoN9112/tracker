import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('canceling a draft status change leaves the filtered catalogue unchanged', async ({ page }, info) => {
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
  const edited = `Сборник ${marker}`
  const other = `Роман ${marker}`
  const finished = `Повесть ${marker}`
  const ids = await Promise.all([[edited, 'reading'], [other, 'reading'], [finished, 'finished']].map(async ([title, status]) => {
    const response = await page.request.post('/api/books', {
      headers, data: { operation_id: randomUUID(), title, status, author: 'Тестовый автор' },
    })
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }))
  const readBooks = async () => {
    const response = await page.request.get('/api/books')
    expect(response.ok()).toBe(true)
    return await response.json() as { id: string; status: string; revision: number }[]
  }
  const fixtures = (books: Awaited<ReturnType<typeof readBooks>>) => ids.map(id => books.find(book => book.id === id))
  const before = await readBooks()
  expect(fixtures(before).map(book => book?.status)).toEqual(['reading', 'reading', 'finished'])
  const total = before.length.toLocaleString('ru-RU')

  await page.reload()
  const search = catalogue.getByRole('searchbox', { name: 'Поиск по названию или автору', exact: true })
  const filter = catalogue.getByLabel('Фильтр по статусу', { exact: true })
  const count = catalogue.getByRole('status').getByText(/^Показано книг:/)
  const titles = catalogue.getByRole('list', { name: 'Список книг', exact: true }).locator('strong')
  await search.fill(marker)
  await catalogue.getByLabel('Порядок книг', { exact: true }).selectOption('title')
  await filter.selectOption('reading')
  const expectReading = async () => {
    await expect(search).toHaveValue(marker)
    await expect(filter).toHaveValue('reading')
    await expect(titles).toHaveText([other, edited])
    await expect(count).toHaveText(`Показано книг: 2 из ${total}.`)
  }
  await expectReading()

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/(books|reading)(\/|$)/.test(path) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${path}`)
    }
  })
  const open = catalogue.getByRole('button', { name: `Изменить статус: ${edited}`, exact: true })
  const draft = catalogue.getByLabel('Новый статус', { exact: true })
  const cancel = catalogue.getByRole('button', { name: 'Отмена', exact: true })
  await open.click()
  await draft.selectOption('finished')
  await expect(draft).toHaveValue('finished')
  await expect(catalogue.getByRole('button', { name: 'Сохранить статус', exact: true })).toBeEnabled()
  await expectReading()
  await cancel.click()
  await expect(draft).toHaveCount(0)
  await expectReading()

  await open.click()
  await expect(draft).toHaveValue('reading')
  await cancel.click()
  await filter.selectOption('finished')
  await expect(titles).toHaveText([finished])
  await expect(count).toHaveText(`Показано книг: 1 из ${total}.`)
  await filter.selectOption('reading')
  await expectReading()
  expect(fixtures(await readBooks())).toEqual(fixtures(before))
  expect(writes).toEqual([])
})
