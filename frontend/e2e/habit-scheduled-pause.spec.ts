import { expect, test } from '@playwright/test'

test('excludes only the paused day between two active days in the habit week', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const name = 'Синтетическая привычка с паузой'
  const id = 'scheduled-pause-fixture'
  const before = '2004-10-21'
  const startOfPause = '2004-10-22'
  const resumed = '2004-10-23'
  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/habits') && request.method() !== 'GET') {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  // Model an already effective one-day pause. The companion API test
  // checks that the backend produces this transition history.
  await page.route(/\/api\/habits$/, route => route.fulfill({ json: [{
    id, name, kind: 'check', created_at: `${before}T08:00:00Z`, revision: 1,
  }] }))
  await page.route('**/api/habits/lifecycle?day=*', route => {
    const day = new URL(route.request().url()).searchParams.get('day')
    return route.fulfill({ json: {
      day, today: resumed, next_effective_day: '2004-10-24',
      habits: [{
        habit_id: id, status: day === startOfPause ? 'paused' : 'active',
        today_status: 'active', revision: 2, scheduled: null,
      }],
    } })
  })
  await page.route('**/api/habits/summary?*', route => {
    const query = new URL(route.request().url()).searchParams
    const end = query.get('end')
    expect(query.get('days')).toBe('7')
    expect([before, startOfPause, resumed]).toContain(end)
    return route.fulfill({ json: {
      start: end === before ? '2004-10-15' : end === startOfPause ? '2004-10-16' : '2004-10-17', end,
      habits: [{
        habit_id: id, name, kind: 'check', done: 1, not_done: end === resumed ? 1 : 0, no_record: 0,
        days: [
          { day: before, status: 'done' },
          ...(end === resumed ? [{ day: resumed, status: 'not_done' }] : []),
        ],
        paused_days: end === before ? [] : [startOfPause],
      }],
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
    await expect(summary.getByText(`Учтено дней: ${end === resumed ? 2 : 1}`, { exact: true })).toBeVisible()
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
  await expectSummary(resumed, () => day.fill(resumed))
  await expect(card.getByText('Состояние на выбранный день: Активна')).toBeVisible()
  await expect(mark.getByRole('button', { name: 'Выполнено', exact: true })).toBeEnabled()
  await summary.getByRole('button', { name: 'Неделя', exact: true }).click()
  await summary.getByText('По дням', { exact: true }).click()
  const week = summary.getByRole('list', { name: `Неделя: ${name}`, exact: true })
  await expect(week.getByRole('listitem')).toHaveCount(7)
  await expect(week.getByRole('button')).toHaveCount(2)
  await expect(week.getByRole('img', { name: '22.10.2004: пауза, день не учитывается', exact: true })).toBeVisible()
  await expect(week.getByRole('img', { name: '20.10.2004: день не учитывается', exact: true })).toBeVisible()
  await expect(week.getByRole('button', { name: 'Открыть день привычки 23.10.2004: Не выполнено', exact: true })).toBeEnabled()
  const previous = week.getByRole('button', { name: 'Открыть день привычки 21.10.2004: Выполнено', exact: true })
  if (info.project.name === 'phone') await previous.tap()
  else await previous.press('Enter')
  await expect(day).toHaveValue(before)
  await expect(day).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(writes).toEqual([])
})
