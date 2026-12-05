import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

async function openHabits(page: Page) {
  await page.goto('/')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Привычки', exact: true, level: 1 })).toBeVisible()
}

test('creates both habit types from navigation and reloads the list', async ({ page }) => {
  await openHabits(page)
  const unique = randomUUID().slice(0, 8)
  const checkName = `Зарядка ${unique}`
  const quantityName = `Чтение ${unique}`
  const name = page.getByLabel('Название', { exact: true })
  const kind = page.getByLabel('Как отслеживать')
  const add = page.getByRole('button', { name: 'Добавить привычку' })
  const habits = page.getByRole('region', { name: 'Мои привычки' })

  await expect(page.getByLabel('Единица измерения')).toHaveCount(0)
  await name.fill(checkName)
  await add.click()
  await expect(habits.getByText(checkName, { exact: true })).toBeVisible()
  await expect(habits.getByRole('listitem').filter({ hasText: checkName }).getByText('Отметка', { exact: true })).toBeVisible()

  await name.fill(quantityName)
  await kind.selectOption('quantity')
  await page.getByLabel('Единица измерения').fill('страницы')
  await page.getByLabel('Описание (необязательно)').fill('Тестовое описание')
  await add.click()
  const quantity = habits.getByRole('listitem').filter({ hasText: quantityName })
  await expect(quantity.getByText('Количество · страницы', { exact: true })).toBeVisible()
  await expect(quantity.getByText('Тестовое описание', { exact: true })).toBeVisible()

  await page.reload()
  await expect(habits.getByText(quantityName, { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Привычки', exact: true })).toHaveAttribute('aria-current', 'page')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('retries an unconfirmed save without creating a duplicate', async ({ page }) => {
  await openHabits(page)
  const habitName = `Прогулка ${randomUUID().slice(0, 8)}`
  const attempts: string[] = []
  await page.route('**/api/habits', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    attempts.push(route.request().postDataJSON().operation_id)
    if (attempts.length === 1) {
      const response = await route.fetch()
      expect(response.status()).toBe(200)
      return route.abort('failed')
    }
    return route.continue()
  })
  await page.getByLabel('Название', { exact: true }).fill(habitName)
  await page.getByRole('button', { name: 'Добавить привычку' }).click()
  await expect(page.getByText('Не удалось подтвердить сохранение.', { exact: false })).toBeVisible()
  await expect(page.getByLabel('Название', { exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Повторить сохранение' }).click()
  await expect(page.getByText('Привычка добавлена.', { exact: true })).toBeVisible()
  const items = page.getByRole('region', { name: 'Мои привычки' })
  await expect(items.getByText(habitName, { exact: true })).toHaveCount(1)
  expect(attempts).toEqual([attempts[0], attempts[0]])
})
