import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

type Total = { habit_id: string; unit: string; amount: string }
type Quantity = Total & { id: string; day: string; revision: number; created_at: string }

test('a confirmed fractional quantity stays a single record after reloading the same day', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()

  const name = `Синтетическое время ${randomUUID().slice(0, 8)}`
  const create = page.getByRole('region', { name: 'Новая привычка', exact: true })
  await create.getByLabel('Название', { exact: true }).fill(name)
  await create.getByLabel('Как отслеживать', { exact: true }).selectOption('quantity')
  await create.getByLabel('Единица измерения', { exact: true }).fill('минут')
  await create.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  await expect(day).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const selected = await day.inputValue()
  const card = page.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
  const total = card.getByRole('status')
  const amount = card.getByLabel('Количество (минут)', { exact: true })
  await expect(total).toHaveText('Нет записей')
  const habitId = await page.evaluate(async title => {
    const response = await fetch('/api/habits')
    if (!response.ok) throw new Error('Test habits unavailable')
    const habits: { id: string; name: string }[] = await response.json()
    const matches = habits.filter(habit => habit.name === title)
    if (matches.length !== 1) throw new Error('Expected one synthetic habit')
    return matches[0].id
  }, name)
  const path = `/api/habits/${habitId}/quantities`
  const writes: string[] = []
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname
    if (pathname.startsWith('/api/habits') && request.method() !== 'GET') writes.push(`${request.method()} ${pathname}`)
  })
  const readSelected = () => page.evaluate(async ({ selected, habitId }) => {
    const response = await fetch('/api/habits/quantities?day=' + encodeURIComponent(selected))
    if (!response.ok) throw new Error('Test quantities unavailable')
    const { day, quantities, totals }: { day: string; quantities: Quantity[]; totals: Total[] } = await response.json()
    return { day, facts: quantities.filter(row => row.habit_id === habitId),
      totals: totals.filter(row => row.habit_id === habitId) }
  }, { selected, habitId })
  expect(await readSelected()).toEqual({ day: selected, facts: [], totals: [] })

  await amount.fill('1,25')
  const [recorded] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === path && response.request().method() === 'POST'),
    card.getByRole('button', { name: 'Записать количество', exact: true }).click(),
  ])
  expect(recorded.status()).toBe(200)
  expect(recorded.request().postDataJSON()).toEqual({ day: selected, amount: '1,25', operation_id: expect.any(String) })
  await expect(total).toHaveText('За день: 1,25 минут')
  const before = await readSelected()
  const expectedTotal = { habit_id: habitId, unit: 'минут', amount: '1.25' }
  expect(before.day).toBe(selected)
  expect(before.totals).toEqual([expectedTotal])
  expect(before.facts).toEqual([{
    ...expectedTotal, id: expect.stringMatching(/^[a-f0-9-]{36}$/), day: selected, revision: 1, created_at: expect.any(String),
  }])

  await page.reload()
  await expect(day).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  if (await day.inputValue() !== selected) await day.fill(selected)
  await expect(day).toHaveValue(selected)
  await expect(total).toHaveText('За день: 1,25 минут')
  await expect(amount).toHaveValue('')
  await card.getByText('Записи за день (1)', { exact: true }).click()
  const records = card.getByRole('list', { name: 'Количественные записи за день', exact: true })
  await expect(records.getByRole('listitem')).toHaveCount(1)
  await expect(records.getByRole('button', { name: 'Исправить запись: 1,25 минут', exact: true })).toBeVisible()
  expect(await readSelected()).toEqual(before)
  expect(writes).toEqual([`POST ${path}`])
})
