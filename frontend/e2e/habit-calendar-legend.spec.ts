import { expect, test } from '@playwright/test'

test('shares one text legend between week and month without writing habit marks', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const fixture = `Подготовка календаря (${info.project.name}-${info.repeatEachIndex})`
  await page.getByLabel('Название', { exact: true }).fill(fixture)
  await page.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
  await expect(page.getByText(fixture, { exact: true })).toBeVisible()
  const day = page.getByLabel('День по Москве:')
  const end = '1989-04-04'
  await day.fill(end)
  const name = 'Пример четырёх состояний'
  const states = [
    { day: '1989-04-01', status: 'done' },
    { day: '1989-04-02', status: 'not_done' },
    { day: '1989-04-03', status: 'no_record' },
  ]
  await page.route('**/api/habits/summary?*', route => {
    const query = new URL(route.request().url()).searchParams
    if (query.get('end') !== end) return route.continue()
    const start = query.get('days') === '30' ? '1989-03-06' : '1989-03-29'
    return route.fulfill({ json: { start, end, habits: [name, 'Вторая привычка'].map((title, index) => ({
      habit_id: `test-calendar-legend-${index}`, kind: 'check', name: title,
      done: 1, not_done: 1, no_record: 1, days: states,
      ...(index === 0 ? { paused_days: [end] } : {}),
    })) } })
  })

  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/habits') && !['GET', 'HEAD'].includes(request.method())) {
      writes.push(request.method())
    }
  })
  const panel = page.getByRole('region', { name: 'Сводка привычек' })
  await panel.getByRole('button', { name: 'Сводка привычек', exact: true }).press('Enter')
  const rows = panel.getByRole('list', { name: 'Итоги по привычкам' })
  const legend = panel.getByRole('list', { name: 'Обозначения календаря привычек' })
  const entries = [
    ['✓', 'Выполнено'], ['×', 'Не выполнено'], ['○', 'Нет записи'], ['—', 'День не учитывается'],
  ]
  for (const [period, gridMode] of [['7 дней', 'Неделя'], ['30 дней', 'Календарь']]) {
    await panel.getByRole('button', { name: period, exact: true }).press('Enter')
    await expect(rows).toBeVisible()
    await expect(legend).toHaveCount(0)
    await panel.getByRole('button', { name: gridMode, exact: true }).press('Enter')
    await expect(legend).toHaveCount(1)
    await expect(legend.getByRole('listitem')).toHaveCount(4)
    for (const [mark, meaning] of entries) {
      const entry = legend.getByRole('listitem').filter({ has: page.getByText(meaning, { exact: true }) })
      await expect(entry.getByText(mark, { exact: true })).toBeVisible()
      await expect(entry.getByText(mark, { exact: true })).toHaveAttribute('aria-hidden', 'true')
      await expect(entry.getByText(meaning, { exact: true })).toBeVisible()
    }
    const row = rows.getByRole('listitem').filter({ hasText: name })
    const disclosure = row.locator('summary')
    if (!await row.locator('details[open]').count()) await disclosure.press('Enter')
    const grid = row.getByRole('list', { name: `${gridMode}: ${name}` })
    if (gridMode === 'Неделя') {
      await expect(disclosure).toHaveAccessibleName('По дням')
      await expect(disclosure).toHaveAccessibleDescription('Дни сетки: 29.03.1989 – 04.04.1989')
      await expect(row.getByText('Дни сетки: 29.03.1989 – 04.04.1989', { exact: true })).toHaveCount(1)
      await expect(disclosure).toBeFocused()
      await disclosure.press('Tab')
      await expect(grid.getByRole('button', { name: 'Открыть день привычки 01.04.1989: Выполнено', exact: true })).toBeFocused()
      await expect(day).toHaveValue(end)
    } else {
      await expect(disclosure).not.toHaveAttribute('aria-describedby')
    }
    for (const [i, state] of states.entries()) {
      const label = `Открыть день привычки ${state.day.split('-').reverse().join('.')}: ${entries[i][1]}`
      await expect(grid.getByRole('button', { name: label, exact: true }).getByText(entries[i][0], { exact: true })).toBeVisible()
    }
    const paused = grid.getByRole('img', { name: '04.04.1989: пауза, день не учитывается', exact: true })
    await expect(paused.getByText('—', { exact: true })).toBeVisible()
    await expect(grid.getByRole('img', { name: '31.03.1989: день не учитывается', exact: true })).toBeVisible()
    await expect(row.getByText('Учтено дней: 3', { exact: true })).toBeVisible()
    await expect(row.getByText('Нет записи: 1', { exact: true })).toBeVisible()
    const legacyRow = rows.getByRole('listitem').filter({ hasText: 'Вторая привычка' })
    if (!await legacyRow.locator('details[open]').count()) await legacyRow.locator('summary').press('Enter')
    const legacyGrid = legacyRow.getByRole('list', { name: `${gridMode}: Вторая привычка` })
    await expect(legacyGrid.getByRole('img', { name: '04.04.1989: день не учитывается', exact: true })).toBeVisible()
    await expect(grid.getByRole('button')).toHaveCount(3)
    await expect(legend).toHaveCount(1)
    await expect(day).toHaveValue(end)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await panel.getByRole('button', { name: 'Список', exact: true }).press('Enter')
  await expect(legend).toHaveCount(0)
  await expect(rows.getByRole('listitem').filter({ hasText: name }).locator('summary')).not.toHaveAttribute('aria-describedby')
  expect(writes).toEqual([])
})
