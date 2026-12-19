import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('each history row keeps its own exercise order after two template edits', async ({ page }) => {
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  await expect(date).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token }
  const write = async (method: 'POST' | 'PUT', path: string, values: object) => {
    const response = await page.request.fetch(path, {
      method, headers, data: { operation_id: randomUUID(), ...values },
    })
    expect(response.ok(), path).toBe(true)
    return (await response.json()).result_id as string
  }
  const tag = randomUUID().slice(0, 8)
  const title = 'Комплекс ' + tag
  const exercise = 'Растяжка ' + tag
  const exerciseId = await write('POST', '/api/activity/exercises', { name: exercise, kind: 'time' })
  const items = (order: number[]) => order.map(planned_count => ({ exercise_id: exerciseId, planned_count }))
  const first = [30, 12, 45]
  const second = [45, 30, 12]
  const current = [12, 45, 30]
  const routineId = await write('POST', '/api/activity/routines', { name: title, items: items(first) })
  const completions = '/api/activity/routine-completions'
  const composition = '/api/activity/routines/' + routineId + '/items'
  await write('POST', completions, { routine_id: routineId, day: '2011-06-11', minutes: 7 })
  await write('PUT', composition, { expected_revision: 1, items: items(second) })
  await write('POST', completions, { routine_id: routineId, day: '2011-06-12', minutes: 11 })
  await write('PUT', composition, { expected_revision: 2, items: items(current) })

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(path)
  })
  await page.reload()
  const selected = '2011-06-13'
  await date.fill(selected)
  const card = page.getByRole('list', { name: 'Сохранённые комплексы' }).getByRole('listitem')
    .filter({ has: page.getByText(title, { exact: true }) })
  await card.getByText(title, { exact: true }).click()
  const template = card.getByRole('list', { name: 'Текущий состав комплекса' }).getByRole('listitem')
  const currentLabels = current.map(seconds => exercise + ' · ' + seconds + ' сек')
  await expect(template).toHaveText(currentLabels)
  await card.getByText('История выполнений', { exact: true }).press('Enter')
  const recent = card.getByRole('list', { name: 'Недавние выполнения', exact: true })
  await expect(recent.locator('time')).toHaveText(['12.06.2011', '11.06.2011'])
  const newer = recent.locator(':scope > li').nth(0)
  const older = recent.locator(':scope > li').nth(1)
  const newerToggle = newer.locator('summary')
  const olderToggle = older.locator('summary')
  const newerPlan = newer.getByRole('list', { name: 'Состав на момент выполнения' }).getByRole('listitem')
  const olderPlan = older.getByRole('list', { name: 'Состав на момент выполнения' }).getByRole('listitem')
  const frozenLabels = (order: number[]) => order.map(seconds => exercise + ' · Плановое время: ' + seconds + ' сек')

  await newerToggle.press('Enter')
  await expect(newerPlan).toHaveText(frozenLabels(second))
  await expect(olderPlan).toHaveCount(0)
  await olderToggle.press('Enter')
  await expect(olderPlan).toHaveText(frozenLabels(first))
  await expect(newerPlan).toHaveText(frozenLabels(second))
  await expect(newerToggle).toContainText('11 мин')
  await expect(olderToggle).toContainText('7 мин')
  await expect(template).toHaveText(currentLabels)
  await expect(date).toHaveValue(selected)
  expect(writes).toEqual([])
})
