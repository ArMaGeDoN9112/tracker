import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

type Quantity = { id: string; habit_id: string; unit: string; amount: string; revision: number }

test('retries a quantity edit on only the intended habit when two habits share a name', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()

  const name = `Синтетическая привычка ${randomUUID().slice(0, 8)}`
  const list = page.getByRole('list', { name: 'Список привычек на день' })
  const card = (unit: string) => list.getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
    .filter({ has: page.getByText(`Количество · ${unit}`, { exact: true }) })
  const date = page.getByLabel('День по Москве:', { exact: true })
  for (const unit of ['страниц', 'минут']) {
    await page.getByLabel('Название', { exact: true }).fill(name)
    await page.getByLabel('Как отслеживать', { exact: true }).selectOption('quantity')
    await page.getByLabel('Единица измерения', { exact: true }).fill(unit)
    await page.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
    await expect(card(unit)).toBeVisible()
  }
  await expect(date).toBeVisible()
  const day = await date.inputValue()
  expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  const habitIds = await page.evaluate(async (title): Promise<string[]> => {
    const response = await fetch('/api/habits')
    if (!response.ok) throw new Error('Test habits unavailable')
    const habits: { id: string; name: string }[] = await response.json()
    return habits.filter(habit => habit.name === title).map(habit => habit.id)
  }, name)
  expect(habitIds).toHaveLength(2)
  for (const unit of ['страниц', 'минут']) {
    const habit = card(unit)
    await expect(habit.getByRole('status')).toHaveText('Нет записей')
    await habit.getByLabel(`Количество (${unit})`, { exact: true }).fill('12')
    await habit.getByRole('button', { name: 'Записать количество', exact: true }).click()
    await expect(habit.getByRole('status')).toHaveText(`За день: 12,00 ${unit}`)
  }
  const readQuantities = () => page.evaluate(async ({ selected, ids }): Promise<Quantity[]> => {
    const response = await fetch('/api/habits/quantities?day=' + selected)
    if (!response.ok) throw new Error('Test quantities unavailable')
    const { quantities }: { quantities: Quantity[] } = await response.json()
    return quantities.filter(row => ids.includes(row.habit_id))
  }, { selected: day, ids: habitIds })
  const before = await readQuantities()
  expect(before).toHaveLength(2)
  const target = before.find(row => row.unit === 'страниц')!
  const other = before.find(row => row.unit === 'минут')!
  expect(target.habit_id).not.toBe(other.habit_id)
  const path = `/api/habits/${target.habit_id}/quantities/${target.id}`
  const attempts: { method: string; path: string; body: string | null }[] = []
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname
    if (pathname.startsWith('/api/habits') && request.method() !== 'GET') {
      attempts.push({ method: request.method(), path: pathname, body: request.postData() })
    }
  })
  let intercepted = 0
  await page.route(url => url.pathname === path, async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    const response = await route.fetch()
    expect(response.status()).toBe(200)
    const first = ++intercepted === 1
    expect(await response.json()).toMatchObject({ replayed: !first })
    if (first) return route.abort('failed')
    return route.fulfill({ response })
  })
  const targetCard = card('страниц')
  const otherCard = card('минут')
  await targetCard.getByText('Записи за день (1)', { exact: true }).click()
  await targetCard.getByRole('button', { name: 'Исправить запись: 12,00 страниц', exact: true }).click()
  await targetCard.getByLabel('Исправленное количество (страниц)', { exact: true }).fill('9,50')
  await targetCard.getByRole('button', { name: 'Сохранить исправление', exact: true }).click()
  await expect(targetCard.getByRole('alert')).toHaveText('Не удалось подтвердить количество. Повторите сохранение.')
  await expect(otherCard.getByRole('button', { name: 'Повторить исправление', exact: true })).toHaveCount(0)
  await expect(otherCard.getByRole('status')).toHaveText('За день: 12,00 минут')
  await targetCard.getByRole('button', { name: 'Повторить исправление', exact: true }).click()

  await expect(targetCard.getByRole('status')).toHaveText('За день: 9,50 страниц')
  await expect(otherCard.getByRole('status')).toHaveText('За день: 12,00 минут')
  for (const habit of [targetCard, otherCard]) {
    await expect(habit.getByText('Записи за день (1)', { exact: true })).toBeVisible()
  }
  await expect(date).toHaveValue(day)
  expect(attempts).toEqual([{ method: 'PUT', path, body: attempts[0]?.body }, attempts[0]])
  expect(JSON.parse(attempts[0].body!)).toEqual({
    amount: '9,50', operation_id: expect.any(String), expected_revision: target.revision,
  })
  const after = await readQuantities()
  expect(after).toHaveLength(2)
  expect(after.find(row => row.id === target.id)).toEqual({ ...target, amount: '9.50', revision: target.revision + 1 })
  expect(after.find(row => row.id === other.id)).toEqual(other)
})
