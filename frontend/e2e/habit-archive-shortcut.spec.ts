import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('opens the confirmed archive from search by keyboard without resetting the day or summary', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const tag = randomUUID().slice(0, 8)
  const active = `Разминка ${tag}`
  const archived = `Растяжка ${tag}`
  const list = page.getByRole('list', { name: 'Список привычек на день' })
  const card = (name: string) => list.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  for (const name of [active, archived]) {
    await page.getByLabel('Название', { exact: true }).fill(name)
    await page.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
    await expect(card(name)).toBeVisible()
  }
  const response = await page.request.get('/api/habits')
  expect(response.ok()).toBe(true)
  const definitions = await response.json() as { id: string; name: string }[]
  const archiveId = definitions.find(habit => habit.name === archived)?.id
  const activeId = definitions.find(habit => habit.name === active)?.id
  expect(archiveId).toBeTruthy()
  expect(activeId).toBeTruthy()
  await page.route('**/api/habits/lifecycle?day=*', async route => {
    const response = await route.fetch()
    const result = await response.json()
    const habits = result.habits.map((entry: { habit_id: string }) => entry.habit_id === archiveId
      ? { ...entry, status: 'archived', today_status: 'archived', scheduled: null } : entry)
    await route.fulfill({ response, json: { ...result, habits } })
  })
  await page.reload()
  const ordinaryArchive = page.getByRole('button', { name: /^Показать архив/ })
  await expect(ordinaryArchive).toBeVisible()
  const search = page.getByRole('searchbox', { name: 'Поиск привычки по названию' })
  const shortcut = page.getByRole('button', { name: 'Открыть архив', exact: true })
  const close = page.getByRole('button', { name: 'Скрыть архив', exact: true })
  const day = page.getByLabel('День по Москве:', { exact: true })
  const selected = await day.inputValue()
  await expect(shortcut).toHaveCount(0)
  await search.fill('   ')
  await expect(shortcut).toHaveCount(0)
  await search.fill(tag)

  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const markPath = `/api/habits/${activeId}/marks`
  await page.route(`**${markPath}`, async route => {
    if (route.request().method() === 'POST') await gate
    await route.continue()
  })
  const markSent = page.waitForRequest(request => new URL(request.url()).pathname === markPath && request.method() === 'POST')
  await card(active).getByRole('button', { name: 'Выполнено', exact: true }).click()
  await markSent
  try {
    await expect(shortcut).toBeDisabled()
    await expect(close).toHaveCount(0)
  } finally {
    release()
  }
  await expect(card(active).getByRole('status')).toHaveText('Выполнено')
  await expect(shortcut).toBeEnabled()

  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const toggle = summary.getByRole('button', { name: 'Сводка привычек', exact: true })
  const month = summary.getByRole('button', { name: '30 дней', exact: true })
  const summarySearch = summary.getByRole('searchbox', { name: 'Поиск по названию в сводке' })
  await toggle.press('Enter')
  await month.press('Enter')
  await summarySearch.fill(active)
  const row = summary.getByRole('list', { name: 'Итоги по привычкам' }).getByRole('listitem').filter({ hasText: active })
  await expect(row.getByText('Выполнено: 1', { exact: true })).toBeVisible()
  await row.locator('summary').press('Enter')
  await expect(row.getByRole('list', { name: `Дни: ${active}` })).toBeVisible()

  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/habits') && !['GET', 'HEAD'].includes(request.method())) {
      writes.push(request.method())
    }
  })
  await search.press('Tab')
  await expect(shortcut).toBeFocused()
  await shortcut.press('Enter')
  await expect(close).toBeFocused()
  await expect(close).toHaveAttribute('aria-expanded', 'true')
  await expect(shortcut).toHaveCount(0)
  await expect(search).toHaveValue(tag)
  await expect(search).toHaveAccessibleDescription('Поиск включает архивные привычки.')
  await expect(day).toHaveValue(selected)
  await expect(card(archived).getByText('Состояние на выбранный день: В архиве', { exact: true })).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(month).toHaveAttribute('aria-pressed', 'true')
  await expect(summarySearch).toHaveValue(active)
  await expect(row.getByRole('list', { name: `Дни: ${active}` })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(writes).toEqual([])
})
