import { expect, test } from '@playwright/test'

test.use({ timezoneId: 'America/Los_Angeles' })

test('returns to the Moscow day from the open activity summary without writing', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  await expect(date).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const today = await date.inputValue()
  const first = new Date(`${today}T00:00:00Z`)
  first.setUTCDate(first.getUTCDate() - 29)
  const start = first.toISOString().slice(0, 10)
  const writes: string[] = []
  const summaryReads: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(url.pathname)
    if (url.pathname.endsWith('/summary')) summaryReads.push(url.pathname + url.search)
  })

  await date.fill('2008-05-20')
  const summary = page.getByRole('region', { name: 'Сводка активности', exact: true })
  const toggle = summary.getByRole('button', { name: 'Сводка активности', exact: true })
  await toggle.click()
  const month = summary.getByRole('button', { name: '30 дней', exact: true })
  await month.click()
  await expect(summary.locator('time')).toHaveCount(2)
  await expect(summary.locator('time').nth(1)).toHaveAttribute('datetime', '2008-05-20')

  const back = summary.getByRole('button', { name: 'Сегодня по Москве', exact: true })
  await expect(back).toBeEnabled()
  if (info.project.name === 'phone') await back.tap()
  else await back.press('Enter')
  await expect(date).toHaveValue(today)
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(month).toHaveAttribute('aria-pressed', 'true')
  await expect(summary.locator('time').nth(0)).toHaveAttribute('datetime', start)
  await expect(summary.locator('time').nth(1)).toHaveAttribute('datetime', today)
  await expect(back).toHaveAttribute('aria-disabled', 'true')
  if (info.project.name === 'desktop') await expect(back).toBeFocused()
  await expect(summary.getByRole('group', { name: 'Итоги прогулок' }).getByRole('status')).toHaveText(/^Дней с прогулкой:/)
  await expect(summary.getByRole('group', { name: 'Итоги комплексов' }).getByRole('status')).toHaveText(/^Выполнено комплексов:/)
  expect(summaryReads.filter(url => url.includes(`end=${today}`) && url.includes('days=30'))).toHaveLength(2)
  expect(writes).toEqual([])
})
