import { expect, test } from '@playwright/test'

test('offers a mark only before the scheduled pause and follows the selected day in the summary', async ({ page }) => {
  const name = 'Синтетическая привычка с паузой'
  const id = 'scheduled-pause-fixture'
  const before = '2004-10-21'
  const startOfPause = '2004-10-22'
  const simulatedToday = '2004-10-23'
  const nextDay = '2004-10-24'
  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/habits') && request.method() !== 'GET') {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  // Both dates have already passed. Supply the same transition history the API
  // would return after the pause became effective, without changing its clock.
  await page.route(/\/api\/habits$/, route => route.fulfill({ json: [{
    id, name, kind: 'check', created_at: `${before}T08:00:00Z`, revision: 1,
  }] }))
  await page.route('**/api/habits/lifecycle?day=*', route => {
    const day = new URL(route.request().url()).searchParams.get('day')
    return route.fulfill({ json: {
      day, today: simulatedToday, next_effective_day: nextDay,
      habits: [{
        habit_id: id, status: day === before ? 'active' : 'paused',
        today_status: 'paused', revision: 1, scheduled: null,
      }],
    } })
  })
  await page.route('**/api/habits/summary?*', route => {
    const query = new URL(route.request().url()).searchParams
    const end = query.get('end')
    expect(query.get('days')).toBe('7')
    expect([before, startOfPause]).toContain(end)
    return route.fulfill({ json: {
      start: end === before ? '2004-10-15' : '2004-10-16', end,
      habits: [{ habit_id: id, name, kind: 'check', done: 0, not_done: 0, no_record: 1,
        days: [{ day: before, status: 'no_record' }] }],
    } })
  })

  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  const card = page.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
  const mark = card.getByRole('group', { name: `Отметка: ${name}` })
  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const toggle = summary.getByRole('button', { name: 'Сводка привычек', exact: true })
  async function expectSummary(end: string, action: () => Promise<void>) {
    const [response] = await Promise.all([page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === '/api/habits/summary' && url.searchParams.get('end') === end
    }), action()])
    expect(response.ok()).toBe(true)
    await expect(summary.locator(`time[datetime="${end}"]`).first()).toBeVisible()
    await expect(summary.getByText('Учтено дней: 1', { exact: true })).toBeVisible()
    await expect(day).toHaveValue(end)
  }

  await day.fill(before)
  await expect(card.getByText('Состояние на выбранный день: Активна')).toBeVisible()
  await expect(mark.getByRole('button', { name: 'Выполнено', exact: true })).toBeEnabled()
  await expect(mark.getByRole('button', { name: 'Не выполнено', exact: true })).toBeEnabled()
  await expectSummary(before, () => toggle.click())
  await expectSummary(startOfPause, () => day.fill(startOfPause))
  await expect(card.getByText('Состояние на выбранный день: На паузе')).toBeVisible()
  await expect(mark).toHaveCount(0)
  await expectSummary(before, () => day.fill(before))
  await expect(card.getByText('Состояние на выбранный день: Активна')).toBeVisible()
  await expect(mark.getByRole('button', { name: 'Выполнено', exact: true })).toBeEnabled()
  expect(writes).toEqual([])
})
