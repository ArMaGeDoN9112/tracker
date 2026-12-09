import { readFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'

test('settings download readable full JSON with a privacy warning', async ({ page }, testInfo) => {
  await page.goto('/?section=diary')
  await expect(page.getByRole('link', { name: 'Экспорт всех данных' })).toHaveCount(0)
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.getByRole('link', { name: 'Настройки', exact: true }).click()
  const settings = page.getByRole('region', { name: 'Настройки' })
  await expect(settings).toContainText('личные сведения')
  await expect(settings).toContainText('мягко удалённые')
  const ids = await page.evaluate(async walkDay => {
    const { csrf_token } = await (await fetch('/api/auth/csrf')).json()
    const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf_token }
    const created = await fetch('/api/entries', { method: 'POST', headers,
      body: JSON.stringify({ operation_id: crypto.randomUUID(), occurred_at: '1970-01-01T00:00:00.123Z', comment: 'Старое 😀\nУдалено', glucose: null }) })
    if (!created.ok) throw new Error('Could not create export fixture')
    const { result_id } = await created.json()
    const deleted = await fetch(`/api/entries/${result_id}/delete`, { method: 'POST', headers,
      body: JSON.stringify({ operation_id: crypto.randomUUID(), expected_revision: 1 }) })
    if (!deleted.ok) throw new Error('Could not delete export fixture')
    const send = async (path: string, data: object, method = 'POST') => {
      const response = await fetch(path, { method, headers, body: JSON.stringify({ operation_id: crypto.randomUUID(), ...data }) })
      if (!response.ok) throw new Error('Could not prepare export fixture')
      return response.json()
    }
    const portion = { id: crypto.randomUUID(), name: 'Ломтик', quantity: '30' }
    const card = { name: 'Историческая карточка', unit: 'g', protein: '10', fat: '5', carbohydrate: '20', calories: '180', portions: [portion] }
    const product = await send('/api/products', card)
    const meal = await send('/api/meals', { occurred_at: '1970-01-01T00:00:00.123Z', meal_type: 'lunch', lines: [
      { id: crypto.randomUUID(), kind: 'product', ...card, quantity: '30', basis_quantity: '100',
        product_id: product.result_id, product_revision: 1, portion, portions: undefined },
      { id: crypto.randomUUID(), kind: 'one_off', name: 'Без веса', protein: '0' },
    ] })
    await send(`/api/meals/${meal.result_id}/delete`, { expected_revision: 1 })
    await send(`/api/products/${product.result_id}`, { ...card, expected_revision: 1, name: 'Новая карточка', protein: '99', portions: [] }, 'PUT')
    const water = await send('/api/water', { volume_ml: 330, occurred_at: '1970-01-01T00:00:00.123Z' })
    await send(`/api/water/${water.result_id}/delete`, { expected_revision: 1 })
    const settings = await (await fetch('/api/water-settings')).json()
    await send('/api/water-settings', { expected_revision: settings.revision, volumes_ml: [330, 125] }, 'PUT')
    const habit = await send('/api/habits', { name: 'Прогулка', kind: 'check' })
    const { day } = await (await fetch('/api/habits/marks')).json()
    const mark = await send(`/api/habits/${habit.result_id}/marks`, { day, status: 'not_done', expected_revision: 0 })
    const { next_effective_day } = await (await fetch('/api/habits/lifecycle')).json()
    await send(`/api/habits/${habit.result_id}/lifecycle`, {
      effective_day: next_effective_day, status: 'paused', expected_revision: 0,
    }, 'PUT')
    const reading = await send('/api/habits', { name: 'Чтение', kind: 'quantity', unit: 'страниц' })
    const quantity = await send(`/api/habits/${reading.result_id}/quantities`, { day, amount: '12' })
    const book = await send('/api/books', { title: 'Вымышленная книга', author: 'Тестовый автор', status: 'finished' })
    const pages = await send('/api/reading', { day, book_id: book.result_id, pages: 12 })
    const skipDay = '1970-01-02'
    const { skip_revision } = await (await fetch(`/api/reading?day=${skipDay}`)).json()
    const skip = await send('/api/reading/skip', { day: skipDay, skipped: true, expected_revision: skip_revision })
    const { revision: walkRevision } = await (await fetch(`/api/activity/walk?day=${walkDay}`)).json()
    const walk = await send('/api/activity/walk', {
      day: walkDay, walked: true, expected_revision: walkRevision,
    }, 'PUT')
    const time = await send('/api/activity/exercises', { name: 'Тестовое время', kind: 'time' })
    const check = await send('/api/activity/exercises', { name: 'Тестовая отметка', kind: 'check' })
    const routineItems = [
      { exercise_id: check.result_id as string, planned_count: null },
      { exercise_id: time.result_id as string, planned_count: 30 },
    ]
    const routine = await send('/api/activity/routines', { name: 'Тестовый комплекс', items: routineItems })
    const linkedHabit = await send('/api/habits', { name: 'Связанный комплекс', kind: 'check' })
    const completion = await send('/api/activity/routine-completions', {
      routine_id: routine.result_id, day, minutes: 9, habit_id: linkedHabit.result_id,
    })
    const dayMarks = await (await fetch(`/api/habits/marks?day=${day}`)).json()
    const projected = dayMarks.marks.find((record: { id: string }) => record.id === completion.result_id)
    if (!projected || projected.status !== 'done' || projected.habit_id !== linkedHabit.result_id) {
      throw new Error('Linked completion not projected on the habit day')
    }
    return {
      completion: completion.result_id as string, completionAt: completion.completed_at as string,
      linkedHabit: linkedHabit.result_id as string,
      routine: routine.result_id as string, routineItems,
      walk: walk.result_id as string, walkDay, walkAt: walk.completed_at as string,
      pauseDay: next_effective_day as string, skip: skip.result_id as string, skipDay,
      pages: pages.result_id as string, book: book.result_id as string, entry: result_id as string,
      product: product.result_id as string, meal: meal.result_id as string, water: water.result_id as string,
      habit: habit.result_id as string, mark: mark.result_id as string, day: day as string,
      reading: reading.result_id as string, quantity: quantity.result_id as string,
    }
  }, testInfo.project.name === 'phone' ? '1970-01-04' : '1970-01-03')
  const downloading = page.waitForEvent('download')
  const link = settings.getByRole('link', { name: 'Экспорт всех данных' })
  await link.focus()
  await page.keyboard.press('Enter')
  const download = await downloading
  expect(download.suggestedFilename()).toMatch(/^diabetes-diary-\d+\.json$/)
  expect(await download.failure()).toBeNull()
  const path = await download.path()
  const document = JSON.parse(await readFile(path!, 'utf8'))
  expect(document.schema_version).toBe(19)
  expect(document.routine_completions).toContainEqual({
    id: ids.completion, day: ids.day, minutes: 9, habit_id: ids.linkedHabit, created_at: ids.completionAt,
    snapshot: { routine_id: ids.routine, name: 'Тестовый комплекс', items: [
      { ...ids.routineItems[0], name: 'Тестовая отметка', kind: 'check' },
      { ...ids.routineItems[1], name: 'Тестовое время', kind: 'time' },
    ] },
  })
  expect(document.habit_marks).not.toContainEqual(expect.objectContaining({ habit_id: ids.linkedHabit }))
  expect(document.routines).toContainEqual(expect.objectContaining({
    id: ids.routine, name: 'Тестовый комплекс', items: ids.routineItems,
  }))
  expect(document.walk_marks).toContainEqual({ id: ids.walk, day: ids.walkDay, updated_at: ids.walkAt })
  expect(document.habit_transitions).toContainEqual(expect.objectContaining({
    habit_id: ids.habit, effective_day: ids.pauseDay, status: 'paused', revision: 1,
  }))
  expect(document.books).toContainEqual(expect.objectContaining({
    id: ids.book, title: 'Вымышленная книга', author: 'Тестовый автор', status: 'finished', total_pages: null,
  }))
  expect(document.reading_entries).toContainEqual(expect.objectContaining({
    id: ids.pages, day: ids.day, book_id: ids.book, pages: 12, deleted_at: null,
  }))
  expect(document.reading_skips).toContainEqual(expect.objectContaining({ id: ids.skip, day: ids.skipDay }))
  expect(document.timezone).toBe('Europe/Moscow')
  expect(document.entries).toContainEqual(expect.objectContaining({
    id: ids.entry, occurred_at: '1970-01-01T00:00:00.123Z', comment: 'Старое 😀\nУдалено', glucose: null, bolus: '0.0', revision: 2,
    deleted_at: expect.any(String),
  }))
  expect(Object.keys(document.account).sort()).toEqual(['created_at', 'id', 'login'])
  expect(document.products).toContainEqual(expect.objectContaining({ id: ids.product, revision: 2, protein: '99.00', portions: [] }))
  const historical = document.meals.find((meal: { id: string }) => meal.id === ids.meal)
  expect(historical).toMatchObject({ revision: 2, deleted_at: expect.any(String), lines: [
    expect.objectContaining({ name: 'Историческая карточка', protein: '10.00', basis_quantity: '100.00', quantity: '30.00',
      product_revision: 1, portion: expect.objectContaining({ quantity: '30.00' }), totals: { protein: '3.00', fat: '1.50', carbohydrate: '6.00', calories: '54.00' } }),
    expect.objectContaining({ name: 'Без веса', quantity: null, basis_quantity: null, protein: '0.00', fat: null }),
  ] })
  expect(document.water).toContainEqual(expect.objectContaining({ id: ids.water, volume_ml: 330, deleted_at: expect.any(String) }))
  expect(document.habits).toContainEqual(expect.objectContaining({ id: ids.habit, kind: 'check' }))
  expect(document.habit_marks).toContainEqual(expect.objectContaining({
    id: ids.mark, habit_id: ids.habit, day: ids.day, status: 'not_done', revision: 1,
  }))
  expect(document.habit_quantities).toContainEqual(expect.objectContaining({
    id: ids.quantity, habit_id: ids.reading, day: ids.day, unit: 'страниц', amount: '12.00', deleted_at: null,
  }))
  expect(document.settings.water.volumes_ml).toEqual([330, 125])
})

test('expired export returns to login and requires an explicit retry', async ({ page, context }) => {
  await page.goto('/?section=diary')
  const login = async () => {
    await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
    await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
  }
  await login()
  await page.getByRole('link', { name: 'Настройки', exact: true }).click()
  await context.clearCookies()
  let downloads = 0
  page.on('download', () => downloads++)
  await page.getByRole('link', { name: 'Экспорт всех данных' }).click()
  await expect(page.getByRole('heading', { name: 'Вход в дневник' })).toBeVisible()
  expect(downloads).toBe(0)
  await login()
  await expect(page.getByRole('link', { name: 'Экспорт всех данных' })).toBeVisible()
  expect(downloads).toBe(0)
  const downloading = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Экспорт всех данных' }).click()
  expect(await (await downloading).failure()).toBeNull()
})
