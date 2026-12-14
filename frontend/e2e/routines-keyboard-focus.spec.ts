import { expect, test } from '@playwright/test'

test('Tab skips collapsed routine controls without changing the selected day or its completion', async ({ page }) => {
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()

  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token':
    (await (await page.request.get('/api/auth/csrf')).json()).csrf_token }
  const today = (await (await page.request.get('/api/habits/marks')).json()).day as string
  const day = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10)
  const tag = crypto.randomUUID().slice(0, 8)
  const create = async (path: string, data: object) => {
    const response = await page.request.post(path, { headers, data: { operation_id: crypto.randomUUID(), ...data } })
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const exerciseName = `Шаг ${tag}`
  const exercise = await create('/api/activity/exercises', { name: exerciseName, kind: 'check' })
  const routines = new Map<string, string>()
  for (const prefix of ['А', 'Б']) {
    const name = `${prefix} ${tag}`
    routines.set(name, await create('/api/activity/routines', { name, items: [{ exercise_id: exercise }] }))
  }

  await page.reload()
  await page.getByLabel('Поиск комплексов по названию').fill(tag)
  const cards = page.getByRole('list', { name: 'Сохранённые комплексы' }).locator(':scope > li:visible')
  await expect(cards).toHaveCount(2)
  // Seed the card that actually comes first in keyboard order.
  const first = cards.nth(0)
  const trigger = first.locator(':scope > details > summary')
  const next = cards.nth(1).locator(':scope > details > summary')
  const routineId = routines.get(await trigger.locator('span').innerText())
  expect(routineId).toBeDefined()
  const completionId = await create('/api/activity/routine-completions', { routine_id: routineId, day })
  const readCompletion = async () => {
    const response = await page.request.get(`/api/activity/routines/${routineId}/completion?day=${day}`)
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const before = await readCompletion()
  expect(before).toMatchObject({ day, completion: { id: completionId, revision: 1 } })

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method()))
      writes.push(`${request.method()} ${path}`)
  })
  await date.fill(day)
  const contents = first.getByRole('list', { name: 'Текущий состав комплекса' })
  const snapshot = first.locator('summary').filter({ hasText: 'Состав на момент выполнения' })
  const open = async () => {
    await page.keyboard.press('Enter')
    await expect(trigger).toBeFocused()
    await expect(first.getByText('Комплекс выполнен', { exact: true })).toBeVisible()
    await expect(contents.getByRole('listitem')).toHaveText([exerciseName])
  }
  await trigger.focus()
  await open()
  await page.keyboard.press('Tab')
  await expect(snapshot).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(trigger).toBeFocused()
  await expect(contents).toBeHidden()
  await page.keyboard.press('Tab')
  await expect(next).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(trigger).toBeFocused()
  await open()
  await expect(date).toHaveValue(day)
  expect(await readCompletion()).toEqual(before)
  expect(writes).toEqual([])
})
