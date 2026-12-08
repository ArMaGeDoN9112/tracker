import { expect, test, type Page } from '@playwright/test'

async function openHabits(page: Page) {
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  return { date, card: page.getByRole('region', { name: 'Прогулка', exact: true }) }
}

test('marks and clears only the selected Moscow day, replaying the exact unconfirmed save', async ({ page }) => {
  const { date, card } = await openHabits(page)
  const day = '2000-02-28'
  await date.fill(day)
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  const attempts: unknown[] = []
  await page.route(/\/api\/activity\/walk$/, async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    attempts.push(route.request().postDataJSON())
    if (attempts.length !== 1) return route.continue()
    const applied = await route.fetch()
    expect(applied.status()).toBe(200)
    await route.abort('failed')
  })
  await card.getByRole('button', { name: 'Отметить прогулку', exact: true }).click()
  await expect(card.getByRole('alert')).toContainText('Не удалось подтвердить')
  await expect(date).toBeDisabled()
  await card.getByRole('button', { name: 'Повторить сохранение прогулки' }).click()
  await expect(card.getByRole('status')).toHaveText('Прогулка отмечена')
  expect(attempts).toEqual([expect.objectContaining({ day, walked: true }), attempts[0]])
  await date.fill('2000-02-29')
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  await date.fill(day)
  await expect(card.getByRole('status')).toHaveText('Прогулка отмечена')
  await card.getByRole('button', { name: 'Снять отметку прогулки' }).click()
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  expect(attempts[2]).toMatchObject({ day, walked: false })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('reloads a conflicted revision without retrying a write and keeps other habits usable', async ({ page }) => {
  const { date, card } = await openHabits(page)
  const day = '2001-02-28'
  let failRead = true
  let conflict = true
  let writes = 0
  await page.route('**/api/activity/walk**', async route => {
    if (route.request().method() === 'GET') {
      if (!failRead || new URL(route.request().url()).searchParams.get('day') !== day) return route.continue()
      failRead = false
      return route.fulfill({ status: 503 })
    }
    writes++
    if (!conflict) return route.continue()
    conflict = false
    return route.fulfill({ status: 409, json: { code: 'revision_conflict' } })
  })
  await date.fill(day)
  await expect(card.getByRole('alert')).toHaveText('Не удалось загрузить отметку прогулки.')
  await expect(page.getByRole('button', { name: 'Добавить привычку' })).toBeEnabled()
  await expect(date).toBeEnabled()
  await card.getByRole('button', { name: 'Повторить загрузку прогулки' }).click()
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  await card.getByRole('button', { name: 'Отметить прогулку', exact: true }).click()
  await expect(card.getByRole('alert')).toContainText('Отметка прогулки изменилась')
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  expect(writes).toBe(1)
  await expect(date).toBeEnabled()
  await card.getByRole('button', { name: 'Отметить прогулку', exact: true }).click()
  await expect(card.getByRole('status')).toHaveText('Прогулка отмечена')
  await card.getByRole('button', { name: 'Снять отметку прогулки' }).click()
  await expect(card.getByRole('status')).toHaveText('Нет записи')
})

test('shows only marked days in the selected week and updates after marking or clearing', async ({ page }) => {
  const { date, card } = await openHabits(page)
  const day = '2006-01-03'
  await date.fill(day)
  const summary = card.getByRole('region', { name: 'Прогулки за 7 дней', exact: true })
  const toggle = summary.getByRole('button', { name: 'Прогулки за 7 дней', exact: true })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(summary.getByRole('status')).toHaveText('Дней с прогулкой: 0')
  await expect(summary).toContainText('28.12.2005')
  await expect(summary).toContainText('03.01.2006')

  // Keep the summary open; changing a mark or the date must refresh it.
  await card.getByRole('button', { name: 'Отметить прогулку', exact: true }).click()
  await expect(summary.getByRole('status')).toHaveText('Дней с прогулкой: 1')
  await date.fill('2006-01-02')
  await expect(summary.getByRole('status')).toHaveText('Дней с прогулкой: 0')
  await expect(summary).toContainText('02.01.2006')
  await date.fill(day)
  await expect(summary.getByRole('status')).toHaveText('Дней с прогулкой: 1')
  await card.getByRole('button', { name: 'Снять отметку прогулки' }).click()
  await expect(summary.getByRole('status')).toHaveText('Дней с прогулкой: 0')
})

test('retries unavailable weekly summary separately without reporting a false zero', async ({ page }) => {
  const { date, card } = await openHabits(page)
  await date.fill('2006-02-03')
  let reads = 0
  await page.route('**/api/activity/walk/summary?*', async route => {
    reads++
    if (reads === 1) return route.fulfill({ status: 503 })
    return route.continue()
  })
  const summary = card.getByRole('region', { name: 'Прогулки за 7 дней', exact: true })
  await summary.getByRole('button', { name: 'Прогулки за 7 дней', exact: true }).click()
  await expect(summary.getByRole('alert')).toHaveText('Не удалось загрузить сводку прогулок.')
  await expect(summary.getByText('Дней с прогулкой: 0', { exact: true })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Отметить прогулку', exact: true })).toBeEnabled()
  await summary.getByRole('button', { name: 'Повторить загрузку сводки прогулок' }).click()
  await expect(summary.getByRole('status')).toHaveText('Дней с прогулкой: 0')
  expect(reads).toBe(2)
})
