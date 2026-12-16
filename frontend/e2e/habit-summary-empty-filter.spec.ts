import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('distinguishes an empty period from filtered-out rows and resets filters without reloading', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  await expect(day).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const today = await day.inputValue()
  const name = `Новая привычка ${randomUUID().slice(0, 8)}`
  await page.getByLabel('Название', { exact: true }).fill(name)
  await page.getByRole('button', { name: 'Добавить привычку' }).click()
  const list = page.getByRole('list', { name: 'Список привычек на день' })
  await expect(list.getByText(name, { exact: true })).toBeVisible()

  const writes: string[] = []
  const reads: string[] = []
  page.on('request', request => {
    const { pathname, search } = new URL(request.url())
    if (pathname === '/api/habits/summary') reads.push(search)
    if (pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(pathname)
  })
  const panel = page.getByRole('region', { name: 'Сводка привычек', exact: true })
  const search = panel.getByRole('searchbox')
  const type = panel.getByLabel('Тип привычки в сводке', { exact: true })
  const recorded = panel.getByRole('button', { name: 'Только с записями за период', exact: true })
  const reset = panel.getByRole('button', { name: 'Сбросить фильтры сводки', exact: true })
  const empty = panel.getByText('В этом периоде нет привычек для сводки.', { exact: true })
  const mismatched = panel.getByRole('status').filter({ hasText: 'с таким названием и типом' })
  const rows = panel.getByRole('list', { name: 'Итоги по привычкам' }).locator(':scope > li:visible')

  await panel.getByRole('button', { name: 'Сводка привычек', exact: true }).click()
  await panel.getByRole('button', { name: '30 дней', exact: true }).click()
  await panel.getByRole('button', { name: 'Календарь', exact: true }).click()
  await expect(rows.getByText(name, { exact: true })).toBeVisible()
  const priorRange = await panel.locator('.habit-summary-range time').allTextContents()
  const priorRows = await rows.locator('strong').allTextContents()
  await search.fill(`Нет такой привычки ${randomUUID()}`)
  await type.selectOption('quantity')
  await recorded.press('Space')
  await expect(mismatched).toBeVisible()
  await expect(empty).toHaveCount(0)

  await day.fill('1974-02-16')
  await expect(empty).toBeVisible()
  await expect(mismatched).toHaveCount(0)
  await expect(panel.getByText(/^Совпадений:/)).toHaveCount(0)
  await expect(reset).toHaveCount(0)

  await day.fill(today)
  await expect(mismatched).toBeVisible()
  const before = [...reads]
  await reset.press('Enter')
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('')
  await expect(type).toHaveValue('all')
  await expect(recorded).toHaveAttribute('aria-pressed', 'false')
  await expect(rows.locator('strong')).toHaveText(priorRows)
  await expect(panel.getByRole('button', { name: '30 дней', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(panel.getByRole('button', { name: 'Календарь', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(day).toHaveValue(today)
  expect(await panel.locator('.habit-summary-range time').allTextContents()).toEqual(priorRange)
  expect(reads).toEqual(before)
  expect(writes).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
