import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test.use({ timezoneId: 'America/Los_Angeles' })

test('distinguishes identical reading entries by their saved Moscow time without changing the day or order', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const day = '1954-12-31'
  const bookId = randomUUID()
  const title = 'Одинаковые записи очень длинной синтетической книги'
  const author = 'Автор одноимённых записей'
  const beforeMidnight = '2025-01-03T20:55:00.000Z'
  const afterMidnight = '2025-01-03T21:05:00.000Z'
  await page.route(/\/api\/books$/, route => route.request().method() === 'GET'
    ? route.fulfill({ json: [{ id: bookId, title, author, total_pages: null, status: 'reading', revision: 1 }] })
    : route.continue())
  await page.route(/\/api\/reading\?/, route => {
    const request = route.request()
    if (request.method() !== 'GET' || new URL(request.url()).searchParams.get('day') !== day) return route.continue()
    const entries = [undefined, '2025-01-03T20:25:00.000', beforeMidnight, afterMidnight].map(created_at => ({
      id: randomUUID(), book_id: bookId, day, pages: 5, revision: 1, created_at,
    }))
    return route.fulfill({ json: { day, entries, totals: [{ book_id: bookId, pages: 20 }], total_pages: 20 } })
  })

  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  await expect(date).toBeVisible()

  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(request.method())
    }
  })
  await date.fill(day)
  await expect(journal.getByText('За день: 20 стр.', { exact: true })).toBeVisible()
  await journal.getByText('Отдельные записи (4)', { exact: true }).click()

  const rows = journal.getByRole('list', { name: 'Записи чтения', exact: true }).getByRole('listitem')
  await expect(rows).toHaveCount(4)
  for (const [index, time, stamp] of [[0, '00:05', afterMidnight], [1, '23:55', beforeMidnight]] as const) {
    const row = rows.nth(index)
    const saved = row.locator('time')
    await expect(saved).toHaveText(time)
    await expect(saved).toHaveAttribute('datetime', stamp)
    await expect(row.getByRole('button', { name: /^Исправить страницы:/ })).toHaveAccessibleDescription(`Сохранено в ${time} МСК`)
    const box = await saved.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(320)
  }
  for (const index of [2, 3]) {
    const row = rows.nth(index)
    await expect(row.locator('time')).toHaveCount(0)
    await expect(row.getByRole('button', { name: /^Исправить страницы:/ })).not.toHaveAttribute('aria-describedby')
  }

  const remove = rows.nth(1).getByRole('button', { name: /^Удалить запись чтения:/ })
  await remove.press('Enter')
  const confirm = journal.getByRole('group', { name: 'Подтверждение удаления записи чтения' })
  await expect(confirm).toHaveAccessibleDescription(/31\.12\.1954.*Сохранено в 23:55 МСК/)
  await confirm.getByRole('button', { name: 'Отмена', exact: true }).press('Enter')
  await expect(remove).toBeFocused()
  await expect(date).toHaveValue(day)
  await expect(journal.getByText('За день: 20 стр.', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(writes).toEqual([])
})
