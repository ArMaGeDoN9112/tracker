import { expect, test } from '@playwright/test'

test('sorts Cyrillic titles without changing the order of case ties or the journal selection', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const books = [
    { id: 'anchor', title: 'якорь', author: 'Автор Я' },
    { id: 'upper', title: 'БЕРЕГ', author: 'Автор Б' },
    { id: 'atlas', title: 'атлас', author: 'Автор А' },
    { id: 'lower', title: 'берег', author: 'Автор В' },
    { id: 'mixed', title: 'Берег', author: 'Автор Г' },
  ].map(book => ({ ...book, status: 'reading', created_at: 1700000000, revision: 1, total_pages: null }))
  // The catalogue fixture makes tie order deterministic and puts unrelated titles between ties.
  await page.route(url => url.pathname === '/api/books', route => {
    if (route.request().method() !== 'GET') return route.continue()
    return route.fulfill({ json: books })
  })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const catalogue = page.getByRole('region', { name: 'Мои книги' })
  const sorter = catalogue.getByLabel('Порядок книг')
  const titles = catalogue.getByRole('list', { name: 'Список книг' }).locator('li > strong')
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const picker = journal.getByLabel('Книга', { exact: true })
  const options = picker.locator('option[value]:not([value=""])')
  const pages = journal.getByLabel('Прочитано страниц')
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const day = info.project.name === 'phone' ? '1974-09-10' : '1974-03-10'
  await date.fill(day)
  const empty = journal.getByText('За этот день записей чтения нет.', { exact: true })
  await expect(empty).toBeVisible()
  const original = books.map(book => book.title)
  const labels = books.map(book => `${book.title} · ${book.author}`)
  const alphabetical = ['атлас', 'БЕРЕГ', 'берег', 'Берег', 'якорь']
  await expect(titles).toHaveText(original)
  await expect(options).toHaveText(labels)
  await picker.selectOption('lower')
  await pages.fill('17')
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(path)
  })
  for (const [mode, expected] of [['title', alphabetical], ['catalog', original], ['title', alphabetical]] as const) {
    await sorter.selectOption(mode)
    await expect(titles).toHaveText(expected)
    await expect(options).toHaveText(labels)
    await expect(picker).toHaveValue('lower')
    await expect(picker.locator('option:checked')).toHaveText('берег · Автор В')
    await expect(pages).toHaveValue('17')
    await expect(date).toHaveValue(day)
    await expect(empty).toBeVisible()
  }
  const response = await page.request.get(`/api/reading?day=${day}`)
  expect(response.ok()).toBe(true)
  expect(await response.json()).toMatchObject({ day, entries: [], total_pages: 0 })
  expect(writes).toEqual([])
})
