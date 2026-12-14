import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('distinguishes same-name quantities in both periods, even without any entries', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()

  const name = `Практика ${randomUUID().slice(0, 8)}`
  const units = ['минут', 'повторений']
  const habits = page.getByRole('list', { name: 'Список привычек на день' })
  for (const unit of units) {
    await page.getByLabel('Название', { exact: true }).fill(name)
    await page.getByLabel('Как отслеживать').selectOption('quantity')
    await page.getByLabel('Единица измерения').fill(unit)
    await page.getByRole('button', { name: 'Добавить привычку' }).click()
    await expect(habits.getByText(`Количество · ${unit}`, { exact: true }).last()).toBeVisible()
    await expect(page.getByLabel('Название', { exact: true })).toHaveValue('')
  }
  await page.getByLabel('Название', { exact: true }).fill(name)
  await page.getByLabel('Как отслеживать').selectOption('check')
  await page.getByRole('button', { name: 'Добавить привычку' }).click()
  await expect(habits.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })).toHaveCount(3)

  const firstHabit = habits.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
    .filter({ has: page.getByLabel('Количество (минут)', { exact: true }) })
  await firstHabit.getByLabel('Количество (минут)', { exact: true }).fill('2,25')
  await firstHabit.getByRole('button', { name: 'Записать количество' }).click()
  await expect(firstHabit.getByRole('status')).toHaveText('За день: 2,25 минут')

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/habits') && !['GET', 'HEAD'].includes(request.method())) writes.push(path)
  })
  const panel = page.getByRole('region', { name: 'Сводка привычек' })
  const open = panel.getByRole('button', { name: 'Сводка привычек', exact: true })
  await open.press('Enter')
  await panel.getByRole('searchbox', { name: 'Поиск по названию в сводке' }).fill(name)
  const rows = panel.getByRole('list', { name: 'Итоги по привычкам' }).locator(':scope > li:visible')
  const first = rows.filter({ has: page.getByText(`${name} · минут`, { exact: true }) })
  const second = rows.filter({ has: page.getByText(`${name} · повторений`, { exact: true }) })
  const check = rows.filter({ has: page.locator('.habit-summary-title').getByText(name, { exact: true }) })
    .filter({ hasNot: page.locator('.habit-summary-title .muted') })
  for (const period of ['7 дней', '30 дней']) {
    await panel.getByRole('button', { name: period, exact: true }).press('Enter')
    await expect(rows).toHaveCount(3)
    await expect(first.getByText('За период: 2,25 минут', { exact: true })).toBeVisible()
    await expect(second.getByText('За период нет количественных записей.', { exact: true })).toBeVisible()
    await expect(check.locator('summary')).toHaveText('По дням')
    const disclosure = first.locator('summary')
    await expect(disclosure).toHaveAttribute('aria-label', `По дням: ${name}, минут`)
    await disclosure.press('Enter')
    await expect(first.getByRole('list', { name: `Дни: ${name}` })).toBeVisible()
    const accessibleRow = await first.ariaSnapshot()
    expect(accessibleRow.match(/2,25/g)).toHaveLength(1)
    await disclosure.press('Enter')
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(writes).toEqual([])
})
