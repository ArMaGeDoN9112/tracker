import { expect, test } from '@playwright/test'

test.use({ timezoneId: 'America/Los_Angeles' })

test('keeps seven distinct Moscow dates across leap day in the habit week', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const name = 'Привычка в високосной неделе'
  const id = 'leap-week-fixture'
  const start = '2020-02-25'
  const excludedDay = '2020-02-28'
  const leapDay = '2020-02-29'
  const marchDay = '2020-03-01'
  const end = '2020-03-02'

  await page.route(/\/api\/habits$/, route => route.fulfill({ json: [{
    id, name, kind: 'check', created_at: `${leapDay}T08:00:00Z`,
  }] }))
  await page.route('**/api/habits/summary?*', route => {
    const params = new URL(route.request().url()).searchParams
    expect(params.get('days')).toBe('7')
    expect(params.get('end')).toBe(end)
    return route.fulfill({ json: { start, end, habits: [{
      habit_id: id, name, kind: 'check', done: 1, not_done: 0, no_record: 2,
      days: [
        { day: leapDay, status: 'done' },
        { day: marchDay, status: 'no_record' },
        { day: end, status: 'no_record' },
      ],
    }] } })
  })

  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  const panel = page.getByRole('region', { name: 'Сводка привычек' })
  const toggle = panel.getByRole('button', { name: 'Сводка привычек', exact: true })
  await expect(toggle).toBeVisible()

  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  await day.fill(end)
  await toggle.click()
  await panel.getByRole('button', { name: 'Неделя', exact: true }).click()
  const row = panel.getByRole('list', { name: 'Итоги по привычкам' }).getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
  await row.getByText('По дням', { exact: true }).click()
  const grid = row.getByRole('list', { name: `Неделя: ${name}` })
  await expect(grid.getByRole('listitem')).toHaveCount(7)
  const dates = await grid.locator('time').evaluateAll(nodes => nodes.map(node => node.getAttribute('datetime')))
  expect(dates).toEqual([
    start, '2020-02-26', '2020-02-27', excludedDay, leapDay, marchDay, end,
  ])
  await expect(grid.getByRole('button', { name: 'Открыть день привычки 29.02.2020: Выполнено', exact: true })).toBeVisible()
  await expect(grid.getByRole('button')).toHaveCount(3)
  await grid.getByRole('img', { name: '28.02.2020: день не учитывается', exact: true }).click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(day).toHaveValue(end)

  const march = grid.getByRole('button', { name: 'Открыть день привычки 01.03.2020: Нет записи', exact: true })
  if (info.project.name === 'phone') await march.tap()
  else await march.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(day).toHaveValue(marchDay)
  await expect(day).toBeFocused()
  expect(writes).toEqual([])
})
