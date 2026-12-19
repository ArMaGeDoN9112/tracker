import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('clearing one duration preserves both completion marks and counts only the other minutes', async ({ page }, info) => {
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
  // Keep both fixture periods outside other routine summaries in the shared test database.
  const day = info.project.name === 'phone' ? '1953-06-15' : '1952-06-15'
  const tag = randomUUID().slice(0, 8)
  const exercise_id = await create('/api/activity/exercises', { name: 'Разминка ' + tag, kind: 'time' })
  const seed = async (name: string, minutes: number) => {
    const title = name + ' ' + tag
    const id = await create('/api/activity/routines', { name: title, items: [{ exercise_id, planned_count: 30 }] })
    const completionId = await create('/api/activity/routine-completions', { routine_id: id, day, minutes })
    return { title, completionId, path: '/api/activity/routines/' + id + '/completion?day=' + day }
  }
  const target = await seed('Утренняя разминка', 13)
  const neighbor = await seed('Вечерняя разминка', 22)
  const read = async (path: string) => {
    const response = await page.request.get(path)
    expect(response.ok(), path).toBe(true)
    return await response.json()
  }
  const original = (await read(target.path)).completion
  const untouched = (await read(neighbor.path)).completion
  expect(original).toMatchObject({ id: target.completionId, revision: 1, minutes: 13 })
  expect(untouched).toMatchObject({ id: neighbor.completionId, revision: 1, minutes: 22 })

  await page.reload()
  const card = (title: string) => page.getByRole('list', { name: 'Сохранённые комплексы' }).getByRole('listitem')
    .filter({ has: page.getByText(title, { exact: true }) })
  const first = card(target.title)
  const second = card(neighbor.title)
  const activity = page.getByRole('region', { name: 'Сводка активности', exact: true })
  const totals = activity.getByRole('group', { name: 'Итоги комплексов', exact: true })
  const count = totals.getByText('Выполнено комплексов: 2', { exact: true })
  const mark = (row: typeof first) => row.getByText('Комплекс выполнен', { exact: true })
  const savedMinutes = second.getByText('Длительность: 22 мин', { exact: true })
  const cleared = first.getByText('Длительность не указана', { exact: true })
  const afterTotal = totals.getByText('Записано: 22 мин (для 1 из 2 выполнений)', { exact: true })
  const open = async () => {
    await date.fill(day)
    await first.getByText(target.title, { exact: true }).click()
    await second.getByText(neighbor.title, { exact: true }).click()
    await activity.getByRole('button', { name: 'Сводка активности', exact: true }).click()
    await expect(count).toBeVisible()
    await expect(mark(first)).toBeVisible()
    await expect(mark(second)).toBeVisible()
    await expect(savedMinutes).toBeVisible()
  }
  const writes: { method: string; path: string; data: unknown }[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/activity/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push({ method: request.method(), path, data: request.postDataJSON() })
    }
  })
  await open()
  await expect(totals.getByText('Записано: 35 мин (для 2 из 2 выполнений)', { exact: true })).toBeVisible()
  await first.getByRole('button', { name: 'Изменить минуты', exact: true }).click()
  const minutes = first.getByLabel('Минуты (необязательно)', { exact: true })
  await expect(minutes).toHaveValue('13')
  await minutes.fill('')
  await first.getByRole('button', { name: 'Сохранить минуты', exact: true }).click()
  await expect(cleared).toBeVisible()
  await expect(afterTotal).toBeVisible()
  await expect(count).toBeVisible()
  await expect(mark(first)).toBeVisible()
  await expect(mark(second)).toBeVisible()
  await expect(savedMinutes).toBeVisible()
  await expect(date).toHaveValue(day)

  await page.reload()
  await open()
  await expect(cleared).toBeVisible()
  await expect(afterTotal).toBeVisible()
  expect((await read(target.path)).completion).toEqual({ ...original, revision: 2, minutes: null })
  expect((await read(neighbor.path)).completion).toEqual(untouched)
  expect(writes).toEqual([{
    method: 'PUT', path: '/api/activity/routine-completions/' + target.completionId + '/minutes',
    data: { operation_id: expect.any(String), expected_revision: 1, minutes: null },
  }])
})
