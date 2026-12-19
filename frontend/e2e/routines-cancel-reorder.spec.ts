import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('cancel restores the saved order and leaves the completed snapshot intact', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  await expect(date).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token }
  const create = async (path: string, values: object) => {
    const response = await page.request.post(path, { headers, data: { operation_id: randomUUID(), ...values } })
    expect(response.ok(), path).toBe(true)
    return (await response.json()).result_id as string
  }
  const tag = randomUUID().slice(0, 8)
  const title = `Комплекс ${tag}`
  const exerciseName = `Растяжка ${tag}`
  const exerciseId = await create('/api/activity/exercises', { name: exerciseName, kind: 'time' })
  const original = [30, 12].map(planned_count => ({ exercise_id: exerciseId, planned_count }))
  const routineId = await create('/api/activity/routines', { name: title, items: original })
  const day = '2011-06-11'
  const completionId = await create('/api/activity/routine-completions', { routine_id: routineId, day })
  const read = async (path: string) => {
    const response = await page.request.get(path)
    expect(response.ok(), path).toBe(true)
    return await response.json()
  }
  const completionPath = `/api/activity/routines/${routineId}/completion?day=${day}`
  const before = await read(completionPath)
  expect(before).toMatchObject({ day, completion: { id: completionId, revision: 1 } })
  await page.reload()
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(path)
  })
  const card = page.getByRole('list', { name: 'Сохранённые комплексы' }).getByRole('listitem')
    .filter({ has: page.getByText(title, { exact: true }) })
  const current = card.getByRole('list', { name: 'Текущий состав комплекса' }).getByRole('listitem')
  const history = card.getByRole('list', { name: 'Состав на момент выполнения' }).getByRole('listitem')
  const plans = [30, 12].map(seconds => `${exerciseName} · ${seconds} сек`)
  const frozen = [30, 12].map(seconds => `${exerciseName} · Плановое время: ${seconds} сек`)
  const edit = card.getByRole('button', { name: 'Изменить порядок', exact: true })
  const orderForm = card.getByRole('form', { name: 'Порядок упражнений', exact: true })
  const draft = orderForm.getByRole('list', { name: 'Черновик порядка' }).getByRole('listitem')
  async function openSaved() {
    await date.fill(day)
    await card.getByText(title, { exact: true }).click()
    await expect(current).toHaveText(plans)
    await card.getByText('Состав на момент выполнения', { exact: true }).click()
    await expect(history).toHaveText(frozen)
    await expect(card.getByRole('button', { name: 'Снять отметку комплекса', exact: true })).toBeVisible()
  }
  await openSaved()
  await edit.press('Enter')
  await expect(draft.locator('strong')).toHaveText(plans)
  await draft.nth(1).getByRole('button', { name: /вверх/ }).press('Enter')
  await expect(draft.locator('strong')).toHaveText([plans[1], plans[0]])
  await orderForm.getByRole('button', { name: 'Отменить правку порядка', exact: true }).press('Enter')
  await expect(orderForm).toHaveCount(0)
  await expect(edit).toBeFocused()
  await expect(current).toHaveText(plans)
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([])

  await page.reload()
  await openSaved()
  const stored = (await read('/api/activity/routines')).find((row: { id: string }) => row.id === routineId)
  expect(stored).toMatchObject({ id: routineId, revision: 1, items: original })
  expect(await read(completionPath)).toEqual(before)
  expect(writes).toEqual([])
})
