import { expect, test } from '@playwright/test'

test('the 30-day calendar keeps two pauses separate and opens the active day between them', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const name = 'Синтетическая привычка между паузами'
  const id = '1c2b9f4b-4982-498d-ac63-e5a8067ddf13'
  const first = '2026-12-30'
  const between = '2027-01-02'
  const end = '2027-01-05'
  const pauses = ['2026-12-31', '2027-01-01', '2027-01-03', '2027-01-04']
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/habits') && request.method() !== 'GET') writes.push(`${request.method()} ${path}`)
  })
  // The backend test creates the real transitions; the browser renders the same
  // date boundaries independently of its wall clock.
  await page.route(/\/api\/habits$/, route => route.fulfill({ json: [{
    id, name, kind: 'check', description: '', unit: null, created_at: `${first}T09:00:00Z`, revision: 1,
  }] }))
  await page.route('**/api/habits/lifecycle?day=*', route => {
    const day = new URL(route.request().url()).searchParams.get('day') ?? end
    return route.fulfill({ json: {
      day, today: end, next_effective_day: '2027-01-06',
      habits: [{ habit_id: id, status: pauses.includes(day) ? 'paused' : 'active',
        today_status: 'active', revision: 4, scheduled: null }],
    } })
  })
  await page.route(/\/api\/habits\/marks(?:\?|$)/, route => {
    const day = new URL(route.request().url()).searchParams.get('day') ?? end
    return route.fulfill({ json: {
      day, cleared_marks: [], marks: day === between ? [{
        id: '18bbeb8b-1e4c-40ea-b909-05b1d5e8369d', habit_id: id, day, status: 'done',
        revision: 1, source: 'manual', completion_id: null, updated_at: `${between}T09:00:00Z`,
      }] : [],
    } })
  })
  await page.route('**/api/habits/summary?*', route => {
    const query = new URL(route.request().url()).searchParams
    const days = query.get('days')
    expect(query.get('end')).toBe(end)
    expect(['7', '30']).toContain(days)
    return route.fulfill({ json: {
      start: days === '30' ? '2026-12-07' : first, end,
      habits: [{
        habit_id: id, name, kind: 'check', done: 1, not_done: 1, no_record: 1,
        days: [{ day: first, status: 'not_done' }, { day: between, status: 'done' }, { day: end, status: 'no_record' }],
        paused_days: pauses,
      }],
    } })
  })

  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  await expect(day).toHaveValue(end)
  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const toggle = summary.getByRole('button', { name: 'Сводка привычек', exact: true })
  await toggle.click()
  await summary.getByRole('button', { name: '30 дней', exact: true }).click()
  await summary.getByRole('button', { name: 'Календарь', exact: true }).click()
  await summary.getByText('По дням', { exact: true }).click()
  const grid = summary.getByRole('list', { name: `Календарь: ${name}`, exact: true })
  await expect(grid.getByRole('listitem')).toHaveCount(30)
  await expect(grid.getByRole('button')).toHaveCount(3)
  await expect(grid.getByRole('img', { name: /пауза, день не учитывается$/ })).toHaveCount(4)
  for (const date of pauses) {
    const label = date.split('-').reverse().join('.')
    await expect(grid.getByRole('img', { name: `${label}: пауза, день не учитывается`, exact: true })).toBeVisible()
  }
  await expect(grid.getByRole('img', { name: '29.12.2026: день не учитывается', exact: true })).toBeVisible()
  await expect(summary.getByText('Учтено дней: 3', { exact: true })).toBeVisible()
  await expect(summary.getByText('Выполнено: 1', { exact: true })).toBeVisible()
  await expect(summary.getByText('Не выполнено: 1', { exact: true })).toBeVisible()
  await expect(summary.getByText('Нет записи: 1', { exact: true })).toBeVisible()
  await expect(grid.getByRole('button', { name: 'Открыть день привычки 30.12.2026: Не выполнено', exact: true })).toBeEnabled()
  await expect(grid.getByRole('button', { name: 'Открыть день привычки 05.01.2027: Нет записи', exact: true })).toBeEnabled()
  await grid.getByRole('button', { name: 'Открыть день привычки 02.01.2027: Выполнено', exact: true }).click()
  await expect(day).toHaveValue(between)
  await expect(day).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  const card = page.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
  await expect(card.getByText('Состояние на выбранный день: Активна', { exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Выполнено', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(writes).toEqual([])
})
