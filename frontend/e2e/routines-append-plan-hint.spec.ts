import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('explains why appending is blocked until the open plan edit ends', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  await expect(date).toBeVisible()
  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token }
  const suffix = randomUUID().slice(0, 8)
  const create = async (path: string, data: object) => {
    const response = await page.request.post(path, { headers, data: { operation_id: randomUUID(), ...data } })
    expect(response.ok(), path).toBe(true)
    return (await response.json()).result_id as string
  }
  const exerciseName = `Синтетическое упражнение ${suffix}`
  const exerciseId = await create('/api/activity/exercises', { name: exerciseName, kind: 'time' })
  const items = [{ exercise_id: exerciseId, planned_count: 30 }]
  const names = [`Комплекс А ${suffix}`, `Комплекс Б ${suffix}`]
  const routineId = await create('/api/activity/routines', { name: names[0], items })
  await create('/api/activity/routines', { name: names[1], items })
  await page.reload()
  const day = '1977-08-15'
  await date.fill(day)

  const list = page.getByRole('list', { name: 'Сохранённые комплексы', exact: true })
  const cards = names.map(name => list.locator('details').filter({ has: page.getByText(name, { exact: true }) }))
  for (const [i, card] of cards.entries()) await card.getByText(names[i], { exact: true }).click()
  const appends = cards.map(card => card.getByRole('button', { name: 'Добавить упражнение', exact: true }))
  const plan = cards[0].getByRole('button', { name: 'Изменить план', exact: true })
  const form = cards[0].getByRole('form', { name: 'План упражнений', exact: true })
  const input = form.getByLabel('План 1 (сек, необязательно)', { exact: true })
  const cancel = form.getByRole('button', { name: 'Отменить правку плана', exact: true })
  const hint = 'Чтобы добавить упражнение, сначала завершите правку плана.'
  const planHints = cards.map(card => card.getByText(hint, { exact: true }))
  const compositions = cards.map(card => card.getByRole('list', { name: 'Текущий состав комплекса', exact: true }))
  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  const assertAvailability = async (blocked: boolean) => {
    for (const [i, append] of appends.entries()) {
      if (blocked) {
        await expect(append).toBeDisabled()
        await expect(append).toHaveAccessibleDescription(hint)
        await expect(planHints[i]).toBeVisible()
      } else {
        await expect(append).toBeEnabled()
        await expect(append).not.toHaveAttribute('aria-describedby', /.+/)
        await expect(planHints[i]).toHaveCount(0)
      }
    }
  }
  await assertAvailability(false)
  await plan.press('Enter')
  await expect(form.getByRole('heading')).toBeFocused()
  await input.fill('42')
  await assertAvailability(true)
  await expect(compositions[0].getByRole('listitem')).toHaveText([`${exerciseName} · 30 сек`])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await cancel.press('Enter')
  await expect(plan).toBeFocused()
  await assertAvailability(false)
  expect(writes).toEqual([])

  await plan.click()
  await input.fill('55')
  await assertAvailability(true)
  await form.getByRole('button', { name: 'Сохранить план', exact: true }).click()
  await expect(form).toHaveCount(0)
  await assertAvailability(false)
  await expect(compositions[0].getByRole('listitem')).toHaveText([`${exerciseName} · 55 сек`])
  await expect(compositions[1].getByRole('listitem')).toHaveText([`${exerciseName} · 30 сек`])
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([`PUT /api/activity/routines/${routineId}/items`])
})
