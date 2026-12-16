import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('shows only the last recorded walk inside the selected Moscow period', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  await expect(day).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token }
  const year = info.project.name === 'phone' ? '1996' : '1995'
  for (const suffix of ['03-05', '03-06', '03-27', '04-05']) {
    const response = await page.request.put('/api/activity/walk', {
      headers, data: { operation_id: randomUUID(), day: `${year}-${suffix}`, walked: true, expected_revision: 0 },
    })
    expect(response.ok()).toBe(true)
  }

  await day.fill(`${year}-04-04`)
  const summary = page.getByRole('region', { name: 'Сводка активности', exact: true })
  const totals = summary.getByRole('group', { name: 'Итоги прогулок', exact: true })
  const last = totals.getByText(/^Последняя прогулка:/)
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(request.method())
    }
  })

  await summary.getByRole('button', { name: 'Сводка активности', exact: true }).press('Enter')
  await expect(totals.getByRole('status')).toHaveText('Дней с прогулкой: 0')
  await expect(last).toHaveCount(0)
  await summary.getByRole('button', { name: '30 дней', exact: true }).press('Enter')
  await expect(totals.getByRole('status')).toHaveText('Дней с прогулкой: 2')
  await expect(last).toHaveText(`Последняя прогулка: 27.03.${year}`)
  await expect(day).toHaveValue(`${year}-04-04`)

  await summary.getByRole('button', { name: '7 дней', exact: true }).press('Enter')
  await expect(totals.getByRole('status')).toHaveText('Дней с прогулкой: 0')
  await expect(last).toHaveCount(0)

  await page.route(/\/api\/activity\/walk\/summary\?/, async route => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('days') !== '30') return route.continue()
    const response = await route.fetch()
    const { last_walk_day: oldDate, ...oldResponse } = await response.json()
    expect(oldDate).toBe(`${year}-04-05`)
    await route.fulfill({ response, json: oldResponse })
  })
  await day.fill(`${year}-04-05`)
  await expect(totals.getByRole('status')).toHaveText('Дней с прогулкой: 1')
  await expect(last).toHaveText(`Последняя прогулка: 05.04.${year}`)
  await summary.getByRole('button', { name: '30 дней', exact: true }).press('Enter')
  await expect(totals.getByRole('status')).toHaveText('Дней с прогулкой: 2')
  await expect(last).toHaveCount(0)
  await expect(day).toHaveValue(`${year}-04-05`)
  expect(writes).toEqual([])
})
