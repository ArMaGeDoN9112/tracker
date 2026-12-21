import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps a marked walk after a refusal before clearing and retries the same operation', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  await expect(date).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)

  const year = 1972 + info.repeatEachIndex
  const neighbor = phone ? `${year}-08-15` : `${year}-03-15`
  const day = phone ? `${year}-08-16` : `${year}-03-16`
  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token }
  for (const markedDay of [neighbor, day]) {
    const response = await page.request.put('/api/activity/walk', {
      headers, data: { operation_id: randomUUID(), day: markedDay, walked: true, expected_revision: 0 },
    })
    expect(response.status()).toBe(200)
  }
  async function readWalk(day: string) {
    const response = await page.request.get('/api/activity/walk', { params: { day } })
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const before = await readWalk(day)
  const neighborBefore = await readWalk(neighbor)
  expect(before).toEqual({ day, walked: true, revision: 1 })
  expect(neighborBefore).toEqual({ day: neighbor, walked: true, revision: 1 })

  await date.fill(day)
  const walk = page.getByRole('region', { name: 'Прогулка', exact: true })
  const mark = walk.getByRole('status', { name: '' }).filter({ hasText: /^(Прогулка отмечена|Нет записи)$/ })
  await expect(mark).toHaveText('Прогулка отмечена')
  const summary = walk.getByRole('region', { name: 'Сводка активности', exact: true })
  const toggle = summary.getByRole('button', { name: 'Сводка активности', exact: true })
  await toggle.click()
  const total = summary.getByRole('group', { name: 'Итоги прогулок', exact: true }).getByRole('status')
  await expect(total).toHaveText('Дней с прогулкой: 2')

  const attempts: unknown[] = []
  await page.route(/\/api\/activity\/walk$/, async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    attempts.push(route.request().postDataJSON())
    // Do not forward the first attempt to the API.
    if (attempts.length === 1) return route.fulfill({ status: 503 })
    return route.continue()
  })
  const clear = walk.getByRole('button', { name: 'Снять отметку прогулки', exact: true })
  if (phone) await clear.tap()
  else await clear.press('Enter')
  await expect(walk.getByRole('alert')).toHaveText('Не удалось подтвердить отметку прогулки. Повторите сохранение.')
  await expect(walk.getByText('Нет записи', { exact: true })).toHaveCount(0)
  await expect(total).toHaveText('Сводка обновится после подтверждения отметки.')
  await expect(date).toHaveValue(day)
  await expect(date).toBeDisabled()
  await expect(walk.locator('#walk-mark-day time')).toHaveAttribute('datetime', day)
  expect(await readWalk(day)).toEqual(before)
  expect(await readWalk(neighbor)).toEqual(neighborBefore)
  const summaryBefore = await page.request.get('/api/activity/walk/summary', { params: { end: day, days: 7 } })
  expect(summaryBefore.ok()).toBe(true)
  expect(await summaryBefore.json()).toMatchObject({ end: day, walk_days: 2 })

  expect(attempts).toEqual([{
    operation_id: expect.stringMatching(/^[\da-f-]{36}$/i), day, walked: false, expected_revision: before.revision,
  }])
  const retry = walk.getByRole('button', { name: 'Повторить сохранение прогулки', exact: true })
  if (phone) await retry.tap()
  else await retry.press('Enter')
  await expect(mark).toHaveText('Нет записи')
  await expect(walk.getByRole('alert')).toHaveCount(0)
  await expect(date).toBeEnabled()
  await expect(date).toHaveValue(day)
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(total).toHaveText('Дней с прогулкой: 1')
  await expect(summary.getByText(/^Последняя прогулка:/)).toHaveText(
    `Последняя прогулка: ${neighbor.split('-').reverse().join('.')}`,
  )
  expect(attempts).toEqual([attempts[0], attempts[0]])
  expect(await readWalk(day)).toEqual({ ...before, walked: false, revision: before.revision + 1 })
  expect(await readWalk(neighbor)).toEqual(neighborBefore)
})
