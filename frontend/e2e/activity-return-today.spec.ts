import { expect, test, type Page } from '@playwright/test'

test.use({ timezoneId: 'America/Los_Angeles' })

async function openHabits(page: Page) {
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  return page.getByLabel('День по Москве:', { exact: true })
}

test('returns to the Moscow day from the open activity summary without writing', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const date = await openHabits(page)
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
  await expect(back).toHaveAttribute('aria-disabled', 'false')
  if (info.project.name === 'desktop') await expect(back).toBeFocused()
  await expect(summary.getByRole('group', { name: 'Итоги прогулок' }).getByRole('status')).toHaveText(/^Дней с прогулкой:/)
  await expect(summary.getByRole('group', { name: 'Итоги комплексов' }).getByRole('status')).toHaveText(/^Выполнено комплексов:/)
  expect(summaryReads.filter(url => url.includes(`end=${today}`) && url.includes('days=30'))).toHaveLength(2)
  expect(writes).toEqual([])
})


test('refreshes an open 30-day activity summary after Moscow midnight without writing', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const before = '1988-02-29'
  const after = '1988-03-01'
  let serverDay = before
  const defaults: string[] = []
  await page.clock.setFixedTime(new Date('1988-02-29T20:59:00Z'))
  await page.route(/\/api\/habits\/marks(?:\?.*)?$/, async route => {
    const url = new URL(route.request().url())
    if (route.request().method() !== 'GET' || url.searchParams.has('day')) return route.continue()
    defaults.push(serverDay)
    url.searchParams.set('day', serverDay)
    await route.fulfill({ response: await route.fetch({ url: url.href }) })
  })

  const date = await openHabits(page)
  await expect(date).toHaveValue(before)
  const writes: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(url.pathname)
  })
  const summary = page.getByRole('region', { name: 'Сводка активности', exact: true })
  const toggle = summary.getByRole('button', { name: 'Сводка активности', exact: true })
  await toggle.click()
  const month = summary.getByRole('button', { name: '30 дней', exact: true })
  await month.click()
  const back = summary.getByRole('button', { name: 'Сегодня по Москве', exact: true })
  await expect(summary.locator('time').nth(1)).toHaveAttribute('datetime', before)

  serverDay = after
  await page.clock.setFixedTime(new Date('1988-02-29T21:01:00Z'))
  expect(await page.evaluate(() => new Date().getDate())).toBe(29)
  await expect(date).toHaveValue(before)
  await expect(back).toBeEnabled()
  if (info.project.name === 'phone') await back.tap()
  else await back.press('Enter')
  await expect(date).toHaveValue(after)
  await expect(date).toHaveAttribute('max', after)
  expect(defaults).toContain(after)
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(month).toHaveAttribute('aria-pressed', 'true')
  await expect(summary.locator('time').nth(0)).toHaveAttribute('datetime', '1988-02-01')
  await expect(summary.locator('time').nth(1)).toHaveAttribute('datetime', after)
  await expect(summary.getByRole('group', { name: 'Итоги прогулок' }).getByRole('status')).toHaveText('Дней с прогулкой: 0')
  await expect(summary.getByRole('group', { name: 'Итоги комплексов' }).getByRole('status')).toHaveText(/^Выполнено комплексов:/)
  if (info.project.name === 'desktop') await expect(back).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(writes).toEqual([])
})

test('cannot return to today from the summary while a walk save is pending', async ({ page }) => {
  const date = await openHabits(page)
  const day = '1989-04-04'
  await date.fill(day)
  const walk = page.getByRole('region', { name: 'Прогулка', exact: true })
  const summary = walk.getByRole('region', { name: 'Сводка активности', exact: true })
  await summary.getByRole('button', { name: 'Сводка активности', exact: true }).click()
  const back = summary.getByRole('button', { name: 'Сегодня по Москве', exact: true })
  const writes: unknown[] = []
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/activity/walk', async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    writes.push(route.request().postDataJSON())
    await gate
    await route.fulfill({ status: 409, json: { code: 'revision_conflict' } })
  })
  try {
    await walk.getByRole('button', { name: 'Отметить прогулку', exact: true }).click()
    await expect.poll(() => writes.length).toBe(1)
    await expect(back).toHaveAttribute('aria-disabled', 'true')
    await back.press('Enter')
    await expect(date).toHaveValue(day)
  } finally { release() }
  await expect(walk.getByRole('alert')).toContainText('Отметка прогулки изменилась')
  await expect(back).toBeEnabled()
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([expect.objectContaining({ day, walked: true })])
})

test('keeps unsaved quantity edits and deletion confirmation when using the summary shortcut', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const date = await openHabits(page)
  await expect(date).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const day = await date.inputValue()
  const name = 'Проверочная привычка ' + crypto.randomUUID().slice(0, 8)
  await page.getByLabel('Название', { exact: true }).fill(name)
  await page.getByLabel('Как отслеживать', { exact: true }).selectOption('quantity')
  await page.getByLabel('Единица измерения', { exact: true }).fill('страниц')
  await page.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
  const card = page.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
  await card.getByLabel('Количество (страниц)', { exact: true }).fill('12')
  await card.getByRole('button', { name: 'Записать количество', exact: true }).click()
  await expect(card.getByRole('status')).toHaveText('За день: 12,00 страниц')
  await card.getByText('Записи за день (1)', { exact: true }).click()
  await card.getByRole('button', { name: 'Исправить запись: 12,00 страниц', exact: true }).click()
  const edit = card.getByLabel('Исправленное количество (страниц)', { exact: true })
  await edit.fill('9,50')
  const summary = page.getByRole('region', { name: 'Сводка активности', exact: true })
  const open = summary.getByRole('button', { name: 'Сводка активности', exact: true })
  await open.click()
  const month = summary.getByRole('button', { name: '30 дней', exact: true })
  await month.click()
  const today = summary.getByRole('button', { name: 'Сегодня по Москве', exact: true })
  const writes: string[] = []
  let defaultReads = 0
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(url.pathname)
    if (url.pathname === '/api/habits/marks' && !url.search) defaultReads++
  })

  async function attemptBlockedNavigation() {
    await expect(today).toHaveAttribute('aria-disabled', 'true')
    await expect(today).toHaveAccessibleDescription(/завершите исправление или отмените действие/)
    // A real tap dispatches a click on the focusable aria-disabled button;
    // keyboard activation is likewise guarded inside the handler.
    if (info.project.name === 'phone') await today.tap({ force: true })
    else await today.press('Enter')
    await expect(date).toHaveValue(day)
    expect(defaultReads).toBe(0)
  }

  await attemptBlockedNavigation()
  await expect(edit).toHaveValue('9,50')
  await card.getByRole('button', { name: 'Отмена', exact: true }).click()
  await card.getByRole('button', { name: 'Удалить запись: 12,00 страниц', exact: true }).click()
  await attemptBlockedNavigation()
  await expect(card.getByRole('button', { name: 'Удалить запись', exact: true })).toBeVisible()
  await card.getByRole('button', { name: 'Отмена', exact: true }).click()
  await expect(today).toBeEnabled()
  const refreshed = page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname === '/api/habits/marks' && !url.search
  })
  if (info.project.name === 'phone') await today.tap()
  else await today.press('Enter')
  expect((await (await refreshed).json()).day).toBe(day)
  await expect(open).toHaveAttribute('aria-expanded', 'true')
  await expect(month).toHaveAttribute('aria-pressed', 'true')
  await expect(card.getByRole('status')).toHaveText('За день: 12,00 страниц')
  expect(writes).toEqual([])
})
