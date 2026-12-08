import { expect, test } from '@playwright/test'

test('shows only the 30-day period in a Monday-first calendar and opens its last day', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.getByLabel('Название', { exact: true }).fill(`Тест календаря (${info.project.name})`)
  await page.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
  const date = page.getByLabel('День по Москве:')
  const start = '2024-02-02'
  const end = '2024-03-02'
  const name = 'Привычка в календаре'
  await date.fill(end)

  await page.route('**/api/habits/summary?*', route => {
    const params = new URL(route.request().url()).searchParams
    if (params.get('days') !== '30' || params.get('end') !== end) return route.continue()
    return route.fulfill({ json: { start, end, habits: [{
      habit_id: 'calendar-fixture', name, kind: 'check', done: 1, not_done: 0, no_record: 2,
      days: [{ day: start, status: 'no_record' }, { day: '2024-02-29', status: 'done' }, { day: end, status: 'no_record' }],
    }] } })
  })
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) writes.push(request.method())
  })

  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const toggle = summary.getByRole('button', { name: 'Сводка привычек' })
  await toggle.click()
  await summary.getByRole('button', { name: '30 дней', exact: true }).click()
  await expect(summary.getByRole('button', { name: 'Список', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await summary.getByRole('button', { name: 'Календарь', exact: true }).click()
  const row = summary.getByRole('list', { name: 'Итоги по привычкам' }).getByRole('listitem').filter({ hasText: name })
  await row.getByText('По дням', { exact: true }).click()
  const grid = row.getByRole('list', { name: `Календарь: ${name}` })
  const cells = grid.getByRole('listitem')
  await expect(cells).toHaveCount(30)
  const dates = await grid.locator('time').evaluateAll(elements => elements.map(el => el.getAttribute('datetime')))
  expect(dates).toEqual(Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2024, 1, 2 + i)).toISOString().slice(0, 10)))
  expect(await cells.first().evaluate(el => getComputedStyle(el).gridColumnStart)).toBe('5')
  await expect(grid.getByRole('img', { name: '01.03.2024: день не учитывается', exact: true })).toBeVisible()
  await expect(grid.getByRole('button', { name: 'Открыть день привычки 29.02.2024: Выполнено', exact: true })).toBeVisible()
  await expect(row.getByText('Учтено дней: 3', { exact: true })).toBeVisible()
  await expect(grid.getByRole('button')).toHaveCount(3)
  expect(await grid.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await summary.getByRole('button', { name: 'Список', exact: true }).click()
  await expect(row.getByRole('list', { name: `Дни: ${name}` }).getByRole('listitem')).toHaveCount(3)
  await summary.getByRole('button', { name: 'Календарь', exact: true }).click()
  const last = grid.getByRole('button', { name: 'Открыть день привычки 02.03.2024: Нет записи', exact: true })
  if (info.project.name === 'phone') await last.tap()
  else await last.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(date).toHaveValue(end)
  await expect(page.getByRole('heading', { name: 'Мои привычки' })).toBeFocused()
  expect(writes).toEqual([])
})
