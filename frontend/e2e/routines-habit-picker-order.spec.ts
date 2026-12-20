import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps the selected habit ID after choices reorder and the selected habit is renamed', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  await expect(date).toBeVisible()

  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await (await page.request.get('/api/auth/csrf')).json()).csrf_token }
  const tag = randomUUID().slice(0, 8)
  const name = `Комплекс ${tag}`
  const create = async (path: string, data: object) => {
    const response = await page.request.post(path, { headers, data: { operation_id: randomUUID(), ...data } })
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const exercise = await create('/api/activity/exercises', { name: `Шаг ${tag}`, kind: 'check' })
  const routine = await create('/api/activity/routines', { name, items: [{ exercise_id: exercise }] })
  const firstName = `Движение А ${tag}`
  const secondName = `Движение Б ${tag}`
  const first = await create('/api/habits', { name: firstName, kind: 'check' })
  const second = await create('/api/habits', { name: secondName, kind: 'check' })
  const dayResponse = await page.request.get('/api/habits/marks')
  expect(dayResponse.ok()).toBe(true)
  const { day }: { day: string } = await dayResponse.json()

  let reversed = false
  await page.route(url => url.pathname === '/api/habits', async route => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    const habits: { id: string }[] = await response.json()
    const a = habits.findIndex(habit => habit.id === first)
    const b = habits.findIndex(habit => habit.id === second)
    expect(a).toBeGreaterThanOrEqual(0)
    expect(b).toBeGreaterThanOrEqual(0)
    if ((a > b) !== reversed) [habits[a], habits[b]] = [habits[b], habits[a]]
    await route.fulfill({ response, json: habits })
  })
  await page.reload()
  await date.fill(day)
  const card = page.getByRole('list', { name: 'Сохранённые комплексы' }).getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
  await card.getByText(name, { exact: true }).click()
  await card.getByText('Привычки для связи с комплексом', { exact: true }).click()
  const picker = card.getByLabel('Доступная привычка')
  const pair = picker.locator(`option[value="${first}"], option[value="${second}"]`)
  await expect(pair).toHaveText([firstName, secondName])

  const readMarks = async () => {
    const response = await page.request.get(`/api/habits/marks?day=${day}`)
    expect(response.ok()).toBe(true)
    const { marks }: { marks: { habit_id: string; status: string; source?: string }[] } = await response.json()
    return marks.filter(mark => [first, second].includes(mark.habit_id))
  }
  const mutations: { path: string; method: string; body: unknown }[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/(activity|habits)(\/|$)/.test(path) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      mutations.push({ path, method: request.method(), body: request.postDataJSON() })
    }
  })
  await picker.selectOption(first)
  expect(mutations).toEqual([])
  expect(await readMarks()).toEqual([])

  // A real metadata save refreshes the available choices without changing their IDs.
  // Only the order of the two returned rows is controlled by this test.
  await page.getByRole('button', { name: `Изменить карточку: ${secondName}`, exact: true }).click()
  const editor = page.getByRole('form', { name: 'Редактирование карточки привычки' })
  await editor.getByLabel('Описание привычки (необязательно)').fill('Уточнение')
  reversed = true
  await editor.getByRole('button', { name: 'Сохранить карточку', exact: true }).click()
  await expect(pair).toHaveText([secondName, firstName])
  await expect(picker).toHaveValue(first)
  await expect(date).toHaveValue(day)
  const edit = expect.objectContaining({ path: `/api/habits/${second}/metadata`, method: 'PUT' })
  expect(mutations).toEqual([edit])
  expect(await readMarks()).toEqual([])

  const renamed = `Движение В ${tag}`
  await page.getByRole('button', { name: `Изменить карточку: ${firstName}`, exact: true }).click()
  await editor.getByLabel('Название привычки', { exact: true }).fill(renamed)
  await editor.getByRole('button', { name: 'Сохранить карточку', exact: true }).click()
  await expect(pair).toHaveText([secondName, renamed])
  await expect(picker.locator('option:checked')).toHaveText(renamed)
  await expect(picker).toHaveValue(first)
  await expect(date).toHaveValue(day)
  const rename = expect.objectContaining({
    path: `/api/habits/${first}/metadata`, method: 'PUT', body: expect.objectContaining({ name: renamed }),
  })
  expect(mutations).toEqual([edit, rename])
  expect(await readMarks()).toEqual([])

  const save = card.getByRole('button', { name: 'Отметить комплекс и привычку', exact: true })
  if (phone) await save.tap()
  else await save.press('Enter')
  await expect(card.getByText('Комплекс выполнен', { exact: true })).toBeVisible()
  expect(mutations).toEqual([edit, rename, {
    path: '/api/activity/routine-completions', method: 'POST',
    body: { operation_id: expect.any(String), routine_id: routine, day, habit_id: first },
  }])
  const result = await page.request.get(`/api/activity/routines/${routine}/completion?day=${day}`)
  expect(result.ok()).toBe(true)
  expect(await result.json()).toMatchObject({ completion: { habit_id: first, revision: 1 } })
  expect(await readMarks()).toEqual([
    expect.objectContaining({ habit_id: first, status: 'done', source: 'routine_completion' }),
  ])
  await expect(date).toHaveValue(day)
})
