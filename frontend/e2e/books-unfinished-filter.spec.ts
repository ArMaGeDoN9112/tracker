import { expect, test } from '@playwright/test'

test('hides finished books only in the catalogue without changing the journal draft', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const books = [
    { id: 'to-read', title: 'Планы', author: 'Север', status: 'want_to_read' },
    { id: 'in-progress', title: 'Открытая книга', author: 'Юг', status: 'reading' },
    { id: 'on-hold', title: 'Пауза', author: 'Север', status: 'paused' },
    { id: 'done', title: 'Готовая книга', author: 'Север', status: 'finished' },
  ].map(book => ({ ...book, total_pages: null, revision: 1, created_at: '2026-03-01T00:00:00Z' }))
  await page.route(/\/api\/books$/, route => route.fulfill({ json: books }))
  await page.route('**/api/reading/book-stats', route => route.fulfill({ json: [] }))
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()

  const catalog = page.getByRole('region', { name: 'Мои книги' })
  const titles = catalog.getByRole('list', { name: 'Список книг' }).locator('li > strong')
  const search = catalog.getByRole('searchbox')
  const filter = catalog.getByLabel('Фильтр по статусу', { exact: true })
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const picker = journal.getByLabel('Книга', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц')
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const options = picker.locator('option[value]:not([value=""])')
  const hidden = journal.getByText('Фильтры каталога скрывают выбранную книгу. В журнале она по-прежнему выбрана.', { exact: true })
  await expect(titles).toHaveText(books.map(book => book.title))
  await date.fill('1938-07-14')
  await picker.selectOption('done')
  await pages.fill('18')
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(request.method())
  })

  await filter.selectOption({ label: 'Не прочитаны' })
  await expect(titles).toHaveText(books.slice(0, 3).map(book => book.title))
  await expect(catalog.getByText('Статус фильтра: Не прочитаны')).toBeVisible()
  await expect(catalog.getByText('Показано книг: 3 из 4.')).toBeVisible()
  await expect(hidden).toBeVisible()
  await search.fill('Север')
  await expect(titles).toHaveText(['Планы', 'Пауза'])
  await search.fill('Готовая')
  await expect(titles).toHaveCount(0)
  await expect(catalog.getByText('По запросу есть книги, но не с выбранным статусом.')).toBeVisible()
  await expect(picker).toHaveValue('done')

  await catalog.getByRole('button', { name: 'Сбросить фильтр по статусу', exact: true }).press('Enter')
  await expect(filter).toBeFocused()
  await expect(search).toHaveValue('Готовая')
  await expect(titles).toHaveText(['Готовая книга'])
  await expect(hidden).toHaveCount(0)
  expect(await options.evaluateAll(nodes => nodes.map(node => (node as HTMLOptionElement).value)))
    .toEqual(books.map(book => book.id))
  await expect(picker).toHaveValue('done')
  await expect(pages).toHaveValue('18')
  await expect(date).toHaveValue('1938-07-14')
  const create = page.getByRole('region', { name: 'Новая книга' })
  await expect(create.getByLabel('Статус', { exact: true }).locator('option[value="unfinished"]')).toHaveCount(0)
  expect(writes).toEqual([])
})
