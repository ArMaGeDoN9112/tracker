import { expect, test } from '@playwright/test'

test('shows confirmed zero walks and allows marking a walk with an empty habit catalog', async ({ page }, info) => {
  // Avoid depending on the order in which the suite creates habits. Walk requests use the real API.
  let catalogReads = 0
  await page.route(url => url.pathname === '/api/habits', async route => {
    if (route.request().method() !== 'GET') return route.continue()
    catalogReads++
    await route.fulfill({ json: [] })
  })
  const day = info.project.name === 'phone' ? '1958-06-15' : '1956-06-15'
  const year = day.slice(0, 4)
  const writes: { method: string; path: string; data: unknown }[] = []
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  await expect(date).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push({ method: request.method(), path, data: request.postDataJSON() })
    }
  })
  const empty = page.getByText('Здесь появятся добавленные привычки.', { exact: true })
  const walk = page.getByRole('region', { name: 'Прогулка', exact: true })
  const summary = walk.getByRole('region', { name: 'Сводка активности', exact: true })
  const totals = summary.getByRole('group', { name: 'Итоги прогулок', exact: true })
  const mark = walk.getByRole('button', { name: 'Отметить прогулку', exact: true })
  const clear = walk.getByRole('button', { name: 'Снять отметку прогулки', exact: true })
  const month = summary.getByRole('button', { name: '30 дней', exact: true })
  const week = summary.getByRole('button', { name: '7 дней', exact: true })
  const readSummary = async (days: 7 | 30, action: () => Promise<void>) => {
    const [response] = await Promise.all([
      page.waitForResponse(response => {
        const url = new URL(response.url())
        return response.request().method() === 'GET' && url.pathname === '/api/activity/walk/summary'
          && url.searchParams.get('end') === day && url.searchParams.get('days') === String(days)
      }),
      action(),
    ])
    expect(response.ok()).toBe(true)
    return await response.json()
  }
  await expect(empty).toBeVisible()
  expect(catalogReads).toBeGreaterThan(0)
  await date.fill(day)
  await expect(mark).toBeEnabled()
  const weekly = await readSummary(7, () => summary.getByRole('button', { name: 'Сводка активности', exact: true }).click())
  expect(weekly).toMatchObject({ start: year + '-06-09', end: day, walk_days: 0 })
  await expect(week).toHaveAttribute('aria-pressed', 'true')
  await expect(totals.getByRole('status')).toHaveText('Дней с прогулкой: 0')
  const monthly = await readSummary(30, () => month.click())
  expect(monthly).toMatchObject({ start: year + '-05-17', end: day, walk_days: 0 })
  await expect(month).toHaveAttribute('aria-pressed', 'true')
  await expect(totals.getByRole('status')).toHaveText('Дней с прогулкой: 0')
  await expect(totals.getByText(/Последняя прогулка/)).toHaveCount(0)
  expect(writes).toEqual([])

  await mark.click()
  await expect(clear).toBeEnabled()
  await expect(totals.getByRole('status')).toHaveText('Дней с прогулкой: 1')
  await expect(totals.getByText('Последняя прогулка: 15.06.' + year, { exact: true })).toBeVisible()
  await expect(empty).toBeVisible()

  await clear.click()
  await expect(mark).toBeEnabled()
  await expect(totals.getByRole('status')).toHaveText('Дней с прогулкой: 0')
  await expect(totals.getByText(/Последняя прогулка/)).toHaveCount(0)
  await expect(empty).toBeVisible()
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([true, false].map((walked, expected_revision) => ({
    method: 'PUT', path: '/api/activity/walk',
    data: { operation_id: expect.any(String), day, walked, expected_revision },
  })))
})
