import { randomUUID } from 'node:crypto'
import { expect, test, type Locator } from '@playwright/test'

test('keeps the built-in walk independent of a manual habit with the same name', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  const activate = (button: Locator) => phone ? button.tap() : button.press('Enter')
  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const detail = `Ручная привычка ${randomUUID().slice(0, 8)}`
  await page.getByLabel('Название', { exact: true }).fill('Прогулка')
  await page.getByLabel('Описание (необязательно)').fill(detail)
  await page.getByRole('button', { name: 'Добавить привычку', exact: true }).click()

  const walk = page.getByRole('region', { name: 'Прогулка', exact: true })
  const habit = page.getByRole('list', { name: 'Список привычек на день', exact: true })
    .getByRole('listitem').filter({ has: page.getByText(detail, { exact: true }) })
  const date = page.getByLabel('День по Москве:', { exact: true })
  const walkStatus = walk.getByRole('status')
  const habitStatus = habit.getByRole('status')
  const markWalk = walk.getByRole('button', { name: 'Отметить прогулку', exact: true })
  const clearWalk = walk.getByRole('button', { name: 'Снять отметку прогулки', exact: true })
  const markHabit = habit.getByRole('button', { name: 'Выполнено', exact: true })
  const clearHabit = habit.getByRole('button', { name: 'Снять отметку', exact: true })
  await expect(habit.getByText('Прогулка', { exact: true })).toBeVisible()
  await expect(walkStatus).toHaveText('Нет записи')
  await expect(habitStatus).toHaveText('Нет записи')
  const originalDay = await date.inputValue()
  expect(originalDay).toMatch(/^\d{4}-\d{2}-\d{2}$/)

  const writes: { method: string; path: string; body: Record<string, unknown> }[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname === '/api/activity/walk' || /^\/api\/habits\/[^/]+\/marks$/.test(pathname)) {
      if (['PUT', 'POST'].includes(request.method())) {
        writes.push({ method: request.method(), path: pathname, body: request.postDataJSON() })
      }
    }
  })
  await activate(markWalk)
  await expect(walkStatus).toHaveText('Прогулка отмечена')
  await expect(habitStatus).toHaveText('Нет записи')
  await activate(markHabit)
  await expect(habitStatus).toHaveText('Выполнено')
  await expect(walkStatus).toHaveText('Прогулка отмечена')

  await page.reload()
  await expect(date).toHaveValue(originalDay)
  await expect(walkStatus).toHaveText('Прогулка отмечена')
  await expect(habitStatus).toHaveText('Выполнено')

  await activate(clearWalk)
  await expect(walkStatus).toHaveText('Нет записи')
  await expect(habitStatus).toHaveText('Выполнено')
  await activate(markWalk)
  await expect(walkStatus).toHaveText('Прогулка отмечена')
  await activate(clearHabit)
  await expect(habitStatus).toHaveText('Нет записи')
  await expect(walkStatus).toHaveText('Прогулка отмечена')
  await expect(date).toHaveValue(originalDay)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await activate(clearWalk)
  await expect(walkStatus).toHaveText('Нет записи')
  await expect(habitStatus).toHaveText('Нет записи')
  const habitEndpoint = writes[1]?.path
  expect(habitEndpoint).toMatch(/^\/api\/habits\/[^/]+\/marks$/)
  expect(writes.map(({ method, path, body }) => [method, path, body.day, body.walked ?? body.status])).toEqual([
    ['PUT', '/api/activity/walk', originalDay, true],
    ['POST', habitEndpoint, originalDay, 'done'],
    ['PUT', '/api/activity/walk', originalDay, false],
    ['PUT', '/api/activity/walk', originalDay, true],
    ['POST', habitEndpoint, originalDay, null],
    ['PUT', '/api/activity/walk', originalDay, false],
  ])
})
