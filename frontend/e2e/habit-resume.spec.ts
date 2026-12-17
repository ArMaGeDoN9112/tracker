import { expect, test } from '@playwright/test'

test('opens the restored habit date but not dates inside its archive', async ({ page }, info) => {
  const name = 'Синтетическая привычка после архива'
  const id = 'restored-habit-fixture'
  const before = '2021-12-31'
  const after = '2022-01-03'
  const end = '2022-01-04'
  const isPhone = info.project.name === 'phone'
  if (isPhone) await page.setViewportSize({ width: 320, height: 720 })

  // Archived days are omitted by the real summary API. Use a fixed past range
  // so this browser check does not depend on when the test runs in Moscow.
  await page.route(/\/api\/habits$/, route => route.fulfill({ json: [
    { id, name, kind: 'check', created_at: `${before}T12:00:00Z`, revision: 1 },
  ] }))
  await page.route(/\/api\/habits\/summary\?/, route => {
    const params = new URL(route.request().url()).searchParams
    if (params.get('days') !== '30' || params.get('end') !== end) return route.continue()
    return route.fulfill({ json: { start: '2021-12-06', end, habits: [{
      habit_id: id, name, kind: 'check', done: 1, not_done: 0, no_record: 2,
      days: [{ day: before, status: 'done' }, { day: after, status: 'no_record' }, { day: end, status: 'no_record' }],
    }] } })
  })

  await page.goto('/')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/habits') && request.method() !== 'GET') writes.push(path)
  })
  await day.fill(end)
  const summary = page.getByRole('region', { name: 'Сводка привычек', exact: true })
  const toggle = summary.getByRole('button', { name: 'Сводка привычек', exact: true })
  await toggle.click()
  await summary.getByRole('button', { name: '30 дней', exact: true }).click()
  await summary.getByRole('button', { name: 'Календарь', exact: true }).click()
  await summary.getByText('По дням', { exact: true }).click()

  const grid = summary.getByRole('list', { name: `Календарь: ${name}`, exact: true })
  await expect(grid).toHaveCount(1)
  await expect(grid.getByRole('button')).toHaveCount(3)
  await expect(grid.getByRole('button', { name: 'Открыть день привычки 31.12.2021: Выполнено', exact: true })).toBeVisible()
  for (const date of ['01.01.2022', '02.01.2022']) {
    await expect(grid.getByRole('img', { name: `${date}: день не учитывается`, exact: true })).toBeVisible()
  }
  const restored = grid.getByRole('button', { name: 'Открыть день привычки 03.01.2022: Нет записи', exact: true })
  await expect(grid.getByRole('button', { name: 'Открыть день привычки 04.01.2022: Нет записи', exact: true })).toBeVisible()
  if (isPhone) await restored.tap()
  else await restored.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(day).toHaveValue(after)
  await expect(day).toBeFocused()
  await expect(page.getByRole('region', { name: 'Мои привычки', exact: true }).getByText(name, { exact: true })).toHaveCount(1)
  expect(writes).toEqual([])
})
