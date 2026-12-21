import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('renaming a complex preserves unknown minutes, its saved snapshot and the weekly summary', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  await expect(date).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)

  const year = 1977 + info.repeatEachIndex
  const month = phone ? '10' : '04'
  const day = `${year}-${month}-16`
  const prior = `${year}-${month}-15`
  const label = `Проверка минут ${info.project.name} ${year}`
  const name = `Комплекс: ${label}`
  const renamed = `Новое название: ${label}`
  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token }
  async function create(path: string, data: Record<string, unknown>) {
    const response = await page.request.post(path, { headers, data: { operation_id: randomUUID(), ...data } })
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const root = '/api/activity'
  const exercise = await create(`${root}/exercises`, { name: label, kind: 'time' })
  const id = await create(`${root}/routines`, { name, items: [{ exercise_id: exercise, planned_count: 30 }] })
  const known = await create(`${root}/routine-completions`, { routine_id: id, day: prior, minutes: 13 })
  await page.reload()
  await date.fill(day)
  const list = page.getByRole('list', { name: 'Сохранённые комплексы', exact: true })
  const card = list.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  await card.getByText(name, { exact: true }).click()
  await card.getByRole('button', { name: 'Отметить выполнение комплекса', exact: true }).click()
  await expect(card.getByText('Длительность не указана', { exact: true })).toBeVisible()

  async function get(path: string, params: Record<string, string>) {
    const response = await page.request.get(`${root}/${path}`, { params })
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const completionPath = `routines/${id}/completion`
  const mainRecord = await get(completionPath, { day })
  const priorRecord = await get(completionPath, { day: prior })
  expect(mainRecord.completion).toMatchObject({ revision: 1, minutes: null, snapshot: { name } })
  expect(priorRecord.completion).toMatchObject({ id: known, minutes: 13 })
  const summaryQuery = { days: '7', end: day }
  const summaryBefore = await get('routine-completions/summary', summaryQuery)
  expect(summaryBefore).toEqual({ start: `${year}-${month}-10`, end: day,
    completions: 2, completions_with_minutes: 1, total_minutes: 13,
  })

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(`${request.method()} ${path}`)
  })
  await card.getByRole('button', { name: 'Переименовать комплекс', exact: true }).click()
  const form = page.getByRole('form', { name: 'Переименование комплекса' })
  await form.getByLabel('Новое название комплекса').fill(renamed)
  await form.getByRole('button', { name: 'Сохранить название комплекса', exact: true }).click()
  const after = list.getByRole('listitem').filter({ has: page.getByText(renamed, { exact: true }) })
  await expect(after.getByText('Длительность не указана', { exact: true })).toBeVisible()
  await after.getByText('Состав на момент выполнения', { exact: true }).click()
  await expect(after.getByText(`Название на момент выполнения: ${name}`, { exact: true })).toBeVisible()
  await expect(after.getByRole('list', { name: 'Состав на момент выполнения' })).toContainText('30 сек')

  const summary = page.getByRole('region', { name: 'Сводка активности', exact: true })
  await summary.getByRole('button', { name: 'Сводка активности', exact: true }).click()
  const totals = summary.getByRole('group', { name: 'Итоги комплексов', exact: true })
  await expect(totals.getByText('Выполнено комплексов: 2', { exact: true })).toBeVisible()
  await expect(totals.getByText('Записано: 13 мин (для 1 из 2 выполнений)', { exact: true })).toBeVisible()
  await expect(date).toHaveValue(day)
  expect(await get(completionPath, { day })).toEqual(mainRecord)
  expect(await get(completionPath, { day: prior })).toEqual(priorRecord)
  expect(await get('routine-completions/summary', summaryQuery)).toEqual(summaryBefore)
  expect(writes).toEqual([`PUT ${root}/routines/${id}/name`])
})
