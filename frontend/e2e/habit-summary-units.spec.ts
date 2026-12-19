import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('distinguishes same-name quantities and opens the correct day by keyboard', async ({ page }) => {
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

  const dayPicker = page.getByLabel('День по Москве:', { exact: true })
  const day = await dayPicker.inputValue()
  const dayLabel = `Открыть день привычки ${day.split('-').reverse().join('.')}`
  const previous = new Date(`${day}T12:00:00Z`)
  previous.setUTCDate(previous.getUTCDate() - 1)
  const historicalDay = previous.toISOString().slice(0, 10)
  const historicalLabel = `Открыть день привычки ${historicalDay.split('-').reverse().join('.')}`
  // Only the second fixture has an earlier day, so a name-only lookup cannot pass.
  await page.route('**/api/habits/summary?*', async route => {
    const query = new URL(route.request().url()).searchParams
    if (query.get('days') !== '30' || query.get('end') !== day) return route.continue()
    const response = await route.fetch()
    const data = await response.json()
    const item = data.habits.find((habit: { name: string; unit?: string }) =>
      habit.name === name && habit.unit === units[1])
    if (item) {
      item.days.push({ day: historicalDay, status: 'no_record' })
      item.no_record++
    }
    await route.fulfill({ response, json: data })
  })
  const writes: string[] = []
  const summaryReads: string[] = []
  page.on('request', request => {
    const { pathname: path, search } = new URL(request.url())
    if (path === '/api/habits/summary') summaryReads.push(search)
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
    const firstDay = first.getByRole('button', { name: dayLabel, exact: true })
    const secondDay = second.getByRole('button', { name: dayLabel, exact: true })
    const secondDisclosure = second.locator('summary')
    await expect(secondDisclosure).toHaveAttribute('aria-label', `По дням: ${name}, повторений`)
    await expect(secondDay).toHaveCount(0)
    await page.keyboard.press('Tab')
    await expect(firstDay).toBeFocused()
    await expect(firstDay.locator('time')).toHaveAttribute('datetime', day)
    await expect(firstDay.locator('..')).toHaveAttribute('data-state', 'done')
    await secondDisclosure.press('Enter')
    await page.keyboard.press('Tab')
    await expect(secondDay).toBeFocused()
    await expect(secondDay.locator('time')).toHaveAttribute('datetime', day)
    await expect(secondDay.locator('..')).toHaveAttribute('data-state', 'no_record')
    await expect(firstDay).toBeVisible()
    const accessibleRow = await first.ariaSnapshot()
    expect(accessibleRow.match(/2,25/g)).toHaveLength(1)
    const type = panel.getByLabel('Тип привычки в сводке', { exact: true })
    const before = [...summaryReads]
    const beforeDate = await page.getByLabel('День по Москве:', { exact: true }).inputValue()
    const beforePeriod = await panel.locator('.habit-summary-range time').allTextContents()
    await type.selectOption('check')
    await expect(rows).toHaveCount(1)
    await expect(check).toBeVisible()
    await expect(first).toHaveCount(0)
    await type.selectOption('quantity')
    await expect(rows).toHaveCount(2)
    await expect(first.getByText('За период: 2,25 минут', { exact: true })).toBeVisible()
    await expect(first.getByRole('list', { name: `Дни: ${name}` })).toBeVisible()
    await expect(second.getByText('За период нет количественных записей.', { exact: true })).toBeVisible()
    await expect(check).toHaveCount(0)
    await expect(firstDay).toBeVisible()
    await expect(firstDay.locator('..')).toHaveAttribute('data-state', 'done')
    await expect(secondDay).toBeVisible()
    await expect(secondDay.locator('..')).toHaveAttribute('data-state', 'no_record')

    // Closing one card must not transfer its state to its namesake after filtering.
    await disclosure.press('Enter')
    await expect(firstDay).toHaveCount(0)
    await expect(secondDay).toBeVisible()
    await type.selectOption('check')
    await expect(rows).toHaveCount(1)
    await expect(check).toBeVisible()
    await type.selectOption('quantity')
    await expect(rows).toHaveCount(2)
    await expect(firstDay).toHaveCount(0)
    await expect(secondDay).toBeVisible()
    await expect(secondDay.locator('..')).toHaveAttribute('data-state', 'no_record')
    await disclosure.press('Enter')
    await expect(firstDay).toBeVisible()

    const search = panel.getByRole('searchbox', { name: 'Поиск по названию в сводке' })
    await search.fill(randomUUID())
    await expect(rows).toHaveCount(0)
    await expect(panel.getByText('В сводке нет привычок с таким названием и типом.')).toBeVisible()
    await search.fill(name)
    await expect(type).toHaveValue('quantity')
    await type.selectOption('all')
    await expect(rows).toHaveCount(3)
    await expect(page.getByLabel('День по Москве:', { exact: true })).toHaveValue(beforeDate)
    expect(await panel.locator('.habit-summary-range time').allTextContents()).toEqual(beforePeriod)
    expect(summaryReads).toEqual(before)
    await expect(secondDay).toBeVisible()
    if (period === '30 дней') {
      await secondDisclosure.focus()
      await page.keyboard.press('Tab')
      await expect(secondDay).toBeFocused()
      const historicalButton = second.getByRole('button', { name: historicalLabel, exact: true })
      await expect(first.getByRole('button', { name: historicalLabel, exact: true })).toHaveCount(0)
      await page.keyboard.press('Tab')
      await expect(historicalButton).toBeFocused()
      const readDay = page.waitForRequest(request => {
        const url = new URL(request.url())
        return url.pathname === '/api/habits/marks' && url.searchParams.get('day') === historicalDay
      })
      await page.keyboard.press('Enter')
      await readDay
      await expect(open).toHaveAttribute('aria-expanded', 'false')
      await expect(dayPicker).toHaveValue(historicalDay)
      await expect(dayPicker).toBeFocused()
    } else {
      await disclosure.press('Enter')
      await secondDisclosure.press('Enter')
    }
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(writes).toEqual([])
})
