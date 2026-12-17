import { expect, test } from '@playwright/test'

test.use({ timezoneId: 'America/Los_Angeles' })

test('Today reads the new Moscow date in a tab kept open across midnight', async ({ page }) => {
  const before = '1988-02-29'
  const after = '1988-03-01'
  const history = '1988-02-27'
  await page.clock.setFixedTime(new Date('1988-02-29T20:59:00Z'))
  let serverDay = before
  const defaults: { path: string; day: string }[] = []
  // Control the API's default day independently of the browser clock, while using real empty-day responses.
  await page.route(/\/api\/(?:habits\/marks|reading)(?:\?.*)?$/, async route => {
    const url = new URL(route.request().url())
    if (route.request().method() !== 'GET' || url.searchParams.has('day')) return route.continue()
    defaults.push({ path: url.pathname, day: serverDay })
    url.searchParams.set('day', serverDay)
    await route.fulfill({ response: await route.fetch({ url: url.href }) })
  })

  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const habits = page.getByRole('group', { name: 'День привычек', exact: true })
  const reading = page.getByRole('group', { name: 'День чтения', exact: true })
  const habitDay = habits.getByLabel('День по Москве:', { exact: true })
  const readingDay = reading.getByLabel('День чтения по Москве', { exact: true })
  await expect(habitDay).toHaveValue(before)
  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(pathname)
  })

  await habitDay.fill(history)
  await page.getByRole('link', { name: 'Открыть книги', exact: true }).click()
  await expect(readingDay).toHaveValue(history)
  await expect(page.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()

  serverDay = after
  await page.clock.setFixedTime(new Date('1988-02-29T21:01:00Z'))
  expect(await page.evaluate(() => new Date().getDate())).toBe(29)
  await expect(readingDay).toHaveValue(history)
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  await expect(habitDay).toHaveValue(history)

  await habits.getByRole('button', { name: 'Сегодня', exact: true }).press('Enter')
  await expect(habitDay).toHaveValue(after)
  await expect(habitDay).toHaveAttribute('max', after)
  expect(defaults).toContainEqual({ path: '/api/habits/marks', day: after })
  await page.getByRole('link', { name: 'Открыть книги', exact: true }).click()
  await expect(readingDay).toHaveValue(after)
  await reading.getByRole('button', { name: 'Вчера', exact: true }).press('Enter')
  await expect(readingDay).toHaveValue(before)
  const readingDefaultRequests = defaults.filter(row => row.path === '/api/reading').length
  await reading.getByRole('button', { name: 'Сегодня', exact: true }).press('Enter')
  await expect(readingDay).toHaveValue(after)
  await expect.poll(() => defaults.filter(row => row.path === '/api/reading').length).toBeGreaterThan(readingDefaultRequests)
  expect(defaults).toContainEqual({ path: '/api/reading', day: after })
  await expect(page.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  expect(writes).toEqual([])
})
