import { expect, test } from '@playwright/test'

test('distinguishes unknown book volume, recorded pages and empty history after statistics load', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const books = [
    { id: 'without-volume', title: 'Неизвестный объём', volume: null, reading: 25 },
    { id: 'empty-without-volume', title: 'Без объёма и записей', volume: null, reading: null },
    { id: 'empty-history', title: 'Без записей', volume: 100, reading: null },
    { id: 'quarter', title: 'Четверть книги', volume: 100, reading: 25 },
    { id: 'reread', title: 'Повторное чтение', volume: 100, reading: 120 },
    { id: 'large-volume', title: 'Первые страницы', volume: 300, reading: 1 },
  ]
  await page.route('**/api/books', route => route.fulfill({ json: books.map(book => ({
    id: book.id, title: book.title, author: 'Тестовый автор', status: 'reading',
    total_pages: book.volume, created_at: '2000-01-01T00:00:00Z', revision: 1,
  })) }))
  const stats = books.flatMap(book => book.reading === null ? [] : [{
    book_id: book.id, pages: book.reading, last_read_day: '2000-01-02',
  }])
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  let attempts = 0
  await page.route('**/api/reading/book-stats', async route => {
    if (++attempts === 1) {
      await gate
      return route.fulfill({ status: 503, json: {} })
    }
    await route.fulfill({ json: stats })
  })
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/(books|reading)(\/|$)/.test(path) && request.method() !== 'GET') writes.push(path)
  })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const catalog = page.getByRole('region', { name: 'Мои книги' })
  const card = (title: string) => catalog.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) })
  const progress = catalog.getByText(/^По объёму книги:/)
  const missingVolume = catalog.getByText('Прогресс не рассчитан: объём книги не указан.', { exact: true })
  try {
    await expect(card('Четверть книги')).toBeVisible()
    await expect(catalog.getByRole('status').filter({ hasText: 'Загружаем статистику книг' })).toBeVisible()
    await expect(progress).toHaveCount(0)
    await expect(missingVolume).toHaveCount(0)
  } finally { release() }
  await expect(catalog.getByRole('alert')).toHaveText('Не удалось загрузить статистику книг.')
  await expect(progress).toHaveCount(0)
  await expect(missingVolume).toHaveCount(0)
  await catalog.getByRole('button', { name: 'Повторить загрузку статистики' }).click()
  for (const [title, expected] of [
    ['Без записей', '0 из 100 стр. (0%)'],
    ['Четверть книги', '25 из 100 стр. (25%)'],
    ['Повторное чтение', '120 из 100 стр. · Больше объёма книги'],
    ['Первые страницы', '1 из 300 стр. (меньше 1%)'],
  ]) {
    await expect(card(title).getByText(`По объёму книги: ${expected}`, { exact: true })).toBeVisible()
    await expect(card(title).getByText('Читаю ·', { exact: false })).toBeVisible()
  }
  await expect(card('Неизвестный объём').getByText(/^По объёму книги:/)).toHaveCount(0)
  for (const title of ['Неизвестный объём', 'Четверть книги']) {
    await expect(card(title).getByText(/^Записано: 25 стр\./)).toBeVisible()
    await expect(card(title).getByText(/Последнее чтение:/).locator('time')).toHaveAttribute('datetime', '2000-01-02')
  }
  await expect(card('Неизвестный объём').getByText('Нет записей чтения', { exact: true })).toHaveCount(0)
  await expect(card('Неизвестный объём').getByText('Прогресс не рассчитан: объём книги не указан.', { exact: true })).toBeVisible()
  await expect(missingVolume).toHaveCount(1)
  await expect(card('Без объёма и записей').getByText('Нет записей чтения', { exact: true })).toBeVisible()
  await expect(card('Без объёма и записей').getByText(/^По объёму книги:/)).toHaveCount(0)
  await expect(card('Без записей').getByText('Нет записей чтения', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(writes).toEqual([])
})
