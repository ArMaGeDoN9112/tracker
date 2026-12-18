import { expect, test } from '@playwright/test'

test.use({ timezoneId: 'America/Los_Angeles' })

test('ends both habit summary periods on Moscow Sunday while the device is still on Saturday', async ({ page }) => {
  const end = '2024-06-02'
  const starts = { '7': '2024-05-27', '30': '2024-05-04' }
  const reads: { method: string; days: string | null; end: string | null }[] = []
  await page.setViewportSize({ width: 320, height: 720 })
  await page.clock.setFixedTime(new Date('2024-06-01T21:30:00Z'))
  await page.route(/\/api\/habits\/marks$/, route => route.fulfill({ json: { day: end, marks: [] } }))
  await page.route('**/api/habits/summary?*', route => {
    const params = new URL(route.request().url()).searchParams
    const days = params.get('days')
    reads.push({ method: route.request().method(), days, end: params.get('end') })
    if (days !== '7' && days !== '30') return route.abort()
    return route.fulfill({ json: { start: starts[days], end, habits: [] } })
  })

  await page.goto('/?section=habits')
  expect(await page.evaluate(() => ({
    localDay: new Date().getDay(),
    moscowDay: new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'Europe/Moscow' }).format(new Date()),
  }))).toEqual({ localDay: 6, moscowDay: 'Sunday' })
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  await expect(day).toHaveValue(end)

  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const range = summary.getByText('Период по Москве:', { exact: false })
  await summary.getByRole('button', { name: 'Сводка привычек', exact: true }).click()
  for (const [days, label, dates] of [
    ['7', '7 дней', '27.05.2024'],
    ['30', '30 дней', '04.05.2024'],
    ['7', '7 дней', '27.05.2024'],
  ] as const) {
    const period = summary.getByRole('button', { name: label, exact: true })
    if (await period.getAttribute('aria-pressed') !== 'true') await period.click()
    await expect(period).toHaveAttribute('aria-pressed', 'true')
    await expect(range.locator('time')).toHaveText([dates, '02.06.2024'])
    await expect(range.locator('time').last()).toHaveAttribute('datetime', end)
    await expect(day).toHaveValue(end)
    expect(reads.at(-1)).toEqual({ method: 'GET', days, end })
  }
  expect(reads.map(row => row.days)).toEqual(['7', '30', '7'])
  expect(writes).toEqual([])
})
