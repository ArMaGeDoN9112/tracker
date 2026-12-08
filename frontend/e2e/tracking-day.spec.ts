import { expect, test } from '@playwright/test'

test('uses the same bounded date controls with a keyboard in habits and reading', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()

  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method())) {
      writes.push(request.method())
    }
  })

  const habits = page.getByRole('group', { name: 'День привычек', exact: true })
  const reading = page.getByRole('group', { name: 'День чтения', exact: true })
  const habitDay = habits.getByLabel('День по Москве:', { exact: true })
  const readingDay = reading.getByLabel('День чтения по Москве', { exact: true })
  await expect(habitDay).toBeVisible()
  const today = await habitDay.inputValue()
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  await expect(habits.getByRole('button', { name: 'Следующий день', exact: true })).toBeDisabled()
  await habitDay.fill('2000-03-01')
  await habits.getByRole('button', { name: 'Предыдущий день', exact: true }).press('Enter')
  await expect(habitDay).toHaveValue('2000-02-29')
  await expect(habits.getByRole('button', { name: 'Обновить', exact: true })).toBeEnabled()
  await page.getByRole('link', { name: 'Открыть книги', exact: true }).click()
  await expect(readingDay).toHaveValue('2000-02-29')
  await expect(readingDay).toHaveAttribute('max', today)
  await reading.getByRole('button', { name: 'Следующий день', exact: true }).press('Space')
  await expect(readingDay).toHaveValue('2000-03-01')
  await reading.getByRole('button', { name: 'Сегодня', exact: true }).press('Enter')
  await expect(readingDay).toHaveValue(today)
  await expect(reading.getByRole('button', { name: 'Следующий день', exact: true })).toBeDisabled()
  await expect(reading.getByRole('button', { name: 'Обновить', exact: true })).toHaveCount(0)
  expect(await reading.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  expect(writes).toEqual([])
})
