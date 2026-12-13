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

test('keeps date navigation keyboard-accessible at 320px with double-sized text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()

  const habits = page.getByRole('group', { name: 'День привычек', exact: true })
  const reading = page.getByRole('group', { name: 'День чтения', exact: true })
  const habitDay = habits.getByLabel('День по Москве:', { exact: true })
  await expect(habitDay).toBeVisible()
  const fontSize = (node: Element) => parseFloat(getComputedStyle(node).fontSize)
  const habitToday = habits.getByRole('button', { name: 'Сегодня', exact: true })
  const originalSize = await habitToday.evaluate(fontSize)
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  expect(await habitToday.evaluate(fontSize)).toBeCloseTo(originalSize * 2)
  const today = await habitDay.inputValue()
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(pathname)
  })

  for (const [group, input] of [[habits, 'День по Москве:'], [reading, 'День чтения по Москве']] as const) {
    if (group === reading) await page.getByRole('link', { name: 'Открыть книги', exact: true }).click()
    const date = group.getByLabel(input, { exact: true })
    const todayButton = group.getByRole('button', { name: 'Сегодня', exact: true })
    const yesterday = group.getByRole('button', { name: 'Вчера', exact: true })
    const previous = group.getByRole('button', { name: 'Предыдущий день', exact: true })
    const next = group.getByRole('button', { name: 'Следующий день', exact: true })
    await expect(date).toHaveAttribute('max', today)

    for (const button of [todayButton, yesterday, previous, next]) {
      await expect(button).toBeVisible()
      expect(await button.evaluate(element => {
        const box = element.getBoundingClientRect()
        const text = document.createRange()
        text.selectNodeContents(element)
        const lines = [...text.getClientRects()].filter(line => line.width > 0)
        return box.height >= 44 && box.left >= 0 && box.right <= innerWidth + 1
          && lines.length > 0 && lines.every(line => line.left >= box.left - 1 && line.right <= box.right + 1)
      })).toBe(true)
    }
    await todayButton.press('Enter')
    await expect(date).toHaveValue(today)
    await expect(next).toBeDisabled()
    await expect(date).toHaveAccessibleDescription('Будущие даты по Москве недоступны.')
    await date.fill('1974-04-15')
    await expect(date).toHaveValue('1974-04-15')
    await todayButton.focus()
    await page.keyboard.press('Tab')
    await expect(yesterday).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(previous).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(date).toHaveValue('1974-04-14')
    await page.keyboard.press('Tab')
    await expect(next).toBeFocused()
    await page.keyboard.press('Space')
    await expect(date).toHaveValue('1974-04-15')
  }
  expect(writes).toEqual([])
})
