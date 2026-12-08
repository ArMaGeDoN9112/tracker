import { expect, test } from '@playwright/test'

test('shows how many days are included per habit in both summary periods', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.getByLabel('Название', { exact: true }).fill(`Тест сводки (${info.project.name})`)
  await page.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
  const date = page.getByLabel('День по Москве:')
  const end = '2004-10-22'
  await date.fill(end)

  const syntheticSummary = {
    start: '2004-10-16', end, habits: [
      { habit_id: 'recent-fixture', name: 'Новая привычка', kind: 'check', done: 0, not_done: 0, no_record: 1,
        days: [{ day: end, status: 'no_record' }] },
      { habit_id: 'paused-fixture', name: 'Привычка с паузой', kind: 'quantity', done: 1, not_done: 0, no_record: 1,
        days: [{ day: '2004-10-20', status: 'done' }, { day: end, status: 'no_record' }],
        quantity_totals: [{ unit: 'шт', amount: '2.00' }] },
    ],
  }
  await page.route('**/api/habits/summary?*', route => {
    const params = new URL(route.request().url()).searchParams
    expect(params.get('end')).toBe(end)
    if (params.get('days') === '7') return route.fulfill({ json: syntheticSummary })
    expect(params.get('days')).toBe('30')
    const [recent, paused] = syntheticSummary.habits
    return route.fulfill({ json: { ...syntheticSummary, start: '2004-09-23', habits: [
      recent, { ...paused, no_record: 2, days: [{ day: '2004-10-15', status: 'no_record' }, ...paused.days] },
    ] } })
  })

  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const list = summary.getByRole('list', { name: 'Итоги по привычкам' })
  const recent = list.getByRole('listitem').filter({ hasText: 'Новая привычка' })
  const paused = list.getByRole('listitem').filter({ hasText: 'Привычка с паузой' })
  await summary.getByRole('button', { name: 'Сводка привычек' }).click()
  await expect(recent.getByText('Учтено дней: 1', { exact: true })).toBeVisible()
  await expect(recent.getByText('Нет записи: 1', { exact: true })).toBeVisible()
  await expect(paused.getByText('Учтено дней: 2', { exact: true })).toBeVisible()
  await expect(summary.getByText('Дни до создания привычки, во время паузы и в архиве не учитываются.')).toBeVisible()
  await summary.getByRole('button', { name: 'Неделя', exact: true }).click()
  await paused.getByText('По дням', { exact: true }).click()
  await expect(paused.getByRole('list', { name: 'Неделя: Привычка с паузой' }).getByRole('button')).toHaveCount(2)
  await summary.getByRole('button', { name: '30 дней', exact: true }).click()
  await expect(recent.getByText('Учтено дней: 1', { exact: true })).toBeVisible()
  await expect(paused.getByText('Учтено дней: 3', { exact: true })).toBeVisible()
  await expect(paused.getByText('За период: 2,00 шт', { exact: true })).toBeVisible()
  await paused.getByText('По дням', { exact: true }).click()
  await expect(paused.getByRole('list', { name: 'Дни: Привычка с паузой' }).getByRole('listitem')).toHaveCount(3)
  expect(await summary.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})
