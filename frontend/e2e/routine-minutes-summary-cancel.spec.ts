import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('cancels unsaved routine minutes while the activity summary refreshes', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  const day = phone ? '1991-04-15' : '1991-09-15'
  const name = `Комплекс для правки минут ${randomUUID().slice(0, 8)}`
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token }
  const exercise = await page.request.post('/api/activity/exercises', { headers, data: {
    operation_id: randomUUID(), name, kind: 'check',
  } })
  expect(exercise.ok()).toBe(true)
  const routine = await page.request.post('/api/activity/routines', { headers, data: {
    operation_id: randomUUID(), name, items: [{ exercise_id: (await exercise.json()).result_id }],
  } })
  expect(routine.ok()).toBe(true)
  const id = (await routine.json()).result_id
  const created = await page.request.post('/api/activity/routine-completions', { headers, data: {
    operation_id: randomUUID(), routine_id: id, day, minutes: 12,
  } })
  expect(created.ok()).toBe(true)
  const dayPath = `/api/activity/routines/${id}/completion?day=${day}`
  const before = await page.request.get(dayPath)
  expect(before.ok()).toBe(true)
  const original = await before.json()
  expect(original.completion).toMatchObject({ minutes: 12, revision: 1 })

  await page.reload()
  await date.fill(day)
  const card = page.getByRole('list', { name: 'Сохранённые комплексы', exact: true })
    .locator(':scope > li > details').filter({ has: page.getByText(name, { exact: true }) })
  await card.locator(':scope > summary').click()
  const edit = card.getByRole('button', { name: 'Изменить минуты', exact: true })
  const field = card.getByLabel('Минуты (необязательно)', { exact: true })
  const saved = card.getByText('Длительность: 12 мин', { exact: true })
  const summary = page.getByRole('region', { name: 'Сводка активности', exact: true })
  const totals = summary.getByRole('group', { name: 'Итоги комплексов', exact: true })
  const month = summary.getByRole('button', { name: '30 дней', exact: true })
  const total = totals.getByText('Записано: 12 мин (для 1 из 1 выполнений)', { exact: true })
  await summary.getByRole('button', { name: 'Сводка активности', exact: true }).click()
  await expect(total).toBeVisible()

  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  await edit.click()
  await field.fill('37')

  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  let fetched = false
  await page.route(url => url.pathname === '/api/activity/routine-completions/summary' &&
    url.searchParams.get('days') === '30' && url.searchParams.get('end') === day, async route => {
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    expect(await response.json()).toMatchObject({ end: day, completions: 1, total_minutes: 12 })
    fetched = true
    await hold
    await route.fulfill({ response })
  })
  try {
    await month.click()
    await expect.poll(() => fetched).toBe(true)
    await expect(totals.getByRole('status')).toHaveText('Загружаем сводку комплексов…')
    await expect(field).toHaveValue('37')
    const cancel = card.getByRole('button', { name: 'Отменить правку минут', exact: true })
    if (phone) await cancel.tap()
    else await cancel.press('Enter')
    await expect(field).toHaveCount(0)
    await expect(edit).toBeFocused()
    await expect(saved).toBeVisible()
  } finally { release() }

  await expect(total).toBeVisible()
  await expect(month).toHaveAttribute('aria-pressed', 'true')
  await expect(date).toHaveValue(day)
  await expect(edit).toBeFocused()
  await edit.click()
  await expect(field).toHaveValue('12')
  const after = await page.request.get(dayPath)
  expect(after.ok()).toBe(true)
  expect(await after.json()).toEqual(original)
  expect(writes).toEqual([])
})
