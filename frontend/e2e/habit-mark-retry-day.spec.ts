import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps an unconfirmed manual mark on its original Moscow day', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const name = `Ручная отметка ${randomUUID().slice(0, 8)}`
  await page.getByLabel('Название', { exact: true }).fill(name)
  await page.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
  const daily = page.getByRole('list', { name: 'Список привычек на день', exact: true })
  const card = daily.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  const status = card.getByRole('status')
  const date = page.getByLabel('День по Москве:', { exact: true })
  const previous = page.getByRole('button', { name: 'Предыдущий день', exact: true })
  const next = page.getByRole('button', { name: 'Следующий день', exact: true })
  await expect(status).toHaveText('Нет записи')
  await card.getByRole('button', { name: 'Выполнено', exact: true }).click()
  await expect(status).toHaveText('Выполнено')
  const originalDay = await date.inputValue()
  expect(originalDay).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  const before = new Date(`${originalDay}T12:00:00Z`)
  before.setUTCDate(before.getUTCDate() - 1)
  const previousDay = before.toISOString().slice(0, 10)

  const attempts: { path: string; body: string | null }[] = []
  const replies: unknown[] = []
  const markPath = /\/api\/habits\/[^/]+\/marks$/
  await page.route(markPath, async route => {
    const request = route.request()
    if (request.method() !== 'POST') return route.continue()
    attempts.push({ path: new URL(request.url()).pathname, body: request.postData() })
    const response = await route.fetch()
    expect(response.status()).toBe(200)
    replies.push(await response.json())
    if (attempts.length === 1) return route.abort('failed')
    return route.fulfill({ response })
  })
  const update = card.getByRole('button', { name: 'Не выполнено', exact: true })
  if (phone) await update.tap()
  else await update.press('Enter')
  const retry = page.getByRole('button', { name: 'Повторить отметку', exact: true })
  await expect(retry).toBeEnabled()
  await expect(page.getByText('Не удалось подтвердить отметку. Повторите сохранение.', { exact: true })).toBeVisible()
  await expect(date).toBeDisabled()
  await expect(previous).toBeDisabled()
  await previous.press('Enter')
  await expect(date).toHaveValue(originalDay)
  await expect(status).toHaveText('Выполнено')
  expect(attempts).toHaveLength(1)
  expect(JSON.parse(attempts[0].body ?? '{}')).toEqual({
    day: originalDay, status: 'not_done', expected_revision: 1, operation_id: expect.any(String),
  })
  expect(replies[0]).toMatchObject({ replayed: false, revision: 2 })

  if (phone) await retry.tap()
  else await retry.press('Enter')
  await expect(status).toHaveText('Не выполнено')
  await expect(retry).toHaveCount(0)
  await expect(previous).toBeEnabled()
  expect(attempts).toEqual([attempts[0], attempts[0]])
  expect(replies[1]).toMatchObject({ replayed: true, revision: 2 })

  const readPrevious = page.waitForResponse(response => {
    const url = new URL(response.url())
    return response.ok() && response.request().method() === 'GET' &&
      url.pathname === '/api/habits/marks' && url.searchParams.get('day') === previousDay
  })
  if (phone) await previous.tap()
  else await previous.press('Enter')
  const old = await (await readPrevious).json()
  const habitId = attempts[0].path.split('/')[3]
  expect(old.day).toBe(previousDay)
  expect(old.marks).not.toContainEqual(expect.objectContaining({ habit_id: habitId }))
  expect(old.cleared_marks).not.toContainEqual(expect.objectContaining({ habit_id: habitId }))
  await expect(date).toHaveValue(previousDay)
  await expect(card.getByText('В этот день привычки ещё не было.', { exact: true })).toBeVisible()
  await next.click()
  await expect(date).toHaveValue(originalDay)
  await expect(status).toHaveText('Не выполнено')

  const persisted = await page.evaluate(async day => {
    const res = await fetch(`/api/habits/marks?day=${encodeURIComponent(day)}`, { cache: 'no-store' })
    if (!res.ok) throw new Error('Failed to read saved marks')
    return res.json()
  }, originalDay)
  expect(persisted.marks.filter((mark: { habit_id: string }) => mark.habit_id === habitId)).toEqual([
    expect.objectContaining({ status: 'not_done', revision: 2, source: 'habit' }),
  ])
  expect(attempts).toHaveLength(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
