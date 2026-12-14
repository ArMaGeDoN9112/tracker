import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('searches names in the archive only when open and never changes daily history', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const tag = randomUUID().slice(0, 8)
  const current = `Растяжка утро ${tag}`
  const matchingArchive = `Растяжка вечер ${tag}`
  const otherArchive = `Плавание ${tag}`
  const list = page.getByRole('list', { name: 'Список привычек на день' })
  const card = (name: string) => list.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  for (const name of [current, matchingArchive, otherArchive]) {
    await page.getByLabel('Название', { exact: true }).fill(name)
    await page.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
    await expect(card(name)).toBeVisible()
  }
  await card(current).getByRole('button', { name: 'Выполнено', exact: true }).click()
  await expect(card(current).getByRole('status')).toHaveText('Выполнено')

  const ids = await page.evaluate(async (names: string[]) => {
    const response = await fetch('/api/habits')
    const habits: { id: string; name: string }[] = await response.json()
    return habits.filter(habit => names.includes(habit.name)).map(habit => habit.id)
  }, [matchingArchive, otherArchive])
  expect(ids).toHaveLength(2)
  await page.route('**/api/habits/lifecycle?day=*', async route => {
    const response = await route.fetch()
    const info = await response.json()
    const habits = info.habits.map((entry: { habit_id: string }) =>
      ids.includes(entry.habit_id) ? { ...entry, status: 'archived', today_status: 'archived', revision: 1 } : entry)
    await route.fulfill({ response, json: { ...info, habits } })
  })
  await page.getByRole('button', { name: 'Обновить', exact: true }).click()
  const open = page.getByRole('button', { name: /^Показать архив/ })
  await expect(open).toBeVisible()
  const search = page.getByRole('searchbox', { name: 'Поиск привычки по названию' })
  const day = page.getByLabel('День по Москве:', { exact: true })
  const selected = await day.inputValue()
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(request.method())
  })
  const count = page.getByText(/^Показано архивных привычек:/)
  await search.fill('  СТЯЖКА  ')
  await expect(count).toHaveCount(0)
  await expect(card(current)).toBeVisible()
  await expect(card(matchingArchive)).toHaveCount(0)
  await expect(page.getByText('Поиск включает архивные привычки.')).toHaveCount(0)
  await open.click()
  await expect(search).toHaveAccessibleDescription('Поиск включает архивные привычки.')
  await expect(card(matchingArchive).getByText('Состояние на выбранный день: В архиве')).toBeVisible()
  await expect(card(matchingArchive).getByRole('button', { name: 'Выполнено', exact: true })).toHaveCount(0)
  await expect(card(otherArchive)).toHaveCount(0)
  await expect(count).toHaveText('Показано архивных привычек: 1 из 2.')
  await page.getByLabel('Тип привычки', { exact: true }).selectOption('quantity')
  await expect(card(current)).toHaveCount(0)
  await expect(card(matchingArchive)).toBeVisible()
  await expect(count).toHaveText('Показано архивных привычек: 1 из 2.')
  await page.getByLabel('Тип привычки', { exact: true }).selectOption('all')
  await expect(card(current).getByRole('status')).toHaveText('Выполнено')

  await search.fill(`утро ${tag}`)
  await expect(page.getByText('В архиве ничего не найдено.')).toBeVisible()
  await expect(count).toHaveText('Показано архивных привычек: 0 из 2.')
  await expect(page.getByRole('button', { name: 'Очистить поиск', exact: true })).toBeVisible()
  await expect(card(matchingArchive)).toHaveCount(0)
  await search.fill(`вечер ${tag}`)
  await expect(card(matchingArchive)).toBeVisible()
  await expect(card(current)).toHaveCount(0)
  await page.getByRole('button', { name: 'Скрыть архив', exact: true }).click()
  await expect(count).toHaveCount(0)
  await expect(card(matchingArchive)).toHaveCount(0)
  await expect(search).toHaveValue(`вечер ${tag}`)
  await expect(day).toHaveValue(selected)
  await page.getByRole('button', { name: 'Очистить поиск', exact: true }).click()
  await expect(card(current).getByRole('status')).toHaveText('Выполнено')
  expect(writes).toEqual([])
})
