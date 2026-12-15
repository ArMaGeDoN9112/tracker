import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('filters summary rows by explicit records without changing the saved data or period', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const habits = page.getByRole('list', { name: 'Список привычек на день' })
  const day = page.getByLabel('День по Москве:', { exact: true })
  await expect(day).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const selectedDay = await day.inputValue()

  const prefix = `Фильтр ${randomUUID().slice(0, 8)}`
  const habit = (suffix: string) => habits.getByRole('listitem')
    .filter({ has: page.getByText(`${prefix} ${suffix}`, { exact: true }) })
  for (const [suffix, type] of [
    ['сделано', 'check'], ['пропуск', 'check'], ['пусто', 'check'],
    ['минуты', 'quantity'], ['без минут', 'quantity'],
  ]) {
    await page.getByLabel('Название', { exact: true }).fill(`${prefix} ${suffix}`)
    await page.getByLabel('Как отслеживать').selectOption(type)
    if (type === 'quantity') await page.getByLabel('Единица измерения').fill('минут')
    await page.getByRole('button', { name: 'Добавить привычку' }).click()
    await expect(habit(suffix)).toBeVisible()
    await expect(page.getByLabel('Название', { exact: true })).toHaveValue('')
  }
  await habit('сделано').getByRole('button', { name: 'Выполнено', exact: true }).click()
  await expect(habit('сделано').getByRole('status')).toHaveText('Выполнено')
  await habit('пропуск').getByRole('button', { name: 'Не выполнено', exact: true }).click()
  await expect(habit('пропуск').getByRole('status')).toHaveText('Не выполнено')
  await habit('минуты').getByLabel('Количество (минут)', { exact: true }).fill('2,25')
  await habit('минуты').getByRole('button', { name: 'Записать количество' }).click()
  await expect(habit('минуты').getByRole('status')).toHaveText('За день: 2,25 минут')

  const writes: string[] = []
  const reads: string[] = []
  page.on('request', request => {
    const { pathname, search } = new URL(request.url())
    if (pathname === '/api/habits/summary') reads.push(search)
    if (pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(pathname)
  })
  const panel = page.getByRole('region', { name: 'Сводка привычек', exact: true })
  await panel.getByRole('button', { name: 'Сводка привычек', exact: true }).press('Enter')
  const search = panel.getByRole('searchbox', { name: 'Поиск по названию в сводке' })
  await search.fill(prefix)
  const rows = panel.getByRole('list', { name: 'Итоги по привычкам' }).locator(':scope > li:visible')
  const row = (suffix: string) => rows.filter({
    has: page.locator('.habit-summary-title strong').getByText(`${prefix} ${suffix}`, { exact: true }),
  })
  const toggle = panel.getByRole('button', { name: 'Только с записями за период', exact: true })
  const type = panel.getByLabel('Тип привычки в сводке', { exact: true })
  for (const period of ['7 дней', '30 дней']) {
    await panel.getByRole('button', { name: period, exact: true }).click()
    await expect(rows).toHaveCount(5)
    const range = await panel.locator('.habit-summary-range time').allTextContents()
    const before = [...reads]
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await toggle.press('Space')
    await expect(toggle).toBeFocused()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(rows).toHaveCount(3)
    await expect(panel.getByText(/^Совпадений: 3 из /)).toBeVisible()
    await expect(row('сделано').getByText('Выполнено: 1', { exact: true })).toBeVisible()
    await expect(row('пропуск').getByText('Не выполнено: 1', { exact: true })).toBeVisible()
    await expect(row('минуты').getByText('За период: 2,25 минут', { exact: true })).toBeVisible()
    await type.selectOption('quantity')
    await expect(rows).toHaveCount(1)
    await search.fill(`${prefix} без минут`)
    await expect(rows).toHaveCount(0)
    await expect(panel.getByText('У подходящих привычек нет записей за этот период.')).toBeVisible()
    await toggle.press('Enter')
    await expect(row('без минут')).toBeVisible()
    await expect(type).toHaveValue('quantity')
    await expect(search).toHaveValue(`${prefix} без минут`)
    await search.fill(prefix)
    await type.selectOption('all')
    await expect(rows).toHaveCount(5)
    await expect(day).toHaveValue(selectedDay)
    expect(await panel.locator('.habit-summary-range time').allTextContents()).toEqual(range)
    expect(reads).toEqual(before)
  }
  expect(writes).toEqual([])
})
