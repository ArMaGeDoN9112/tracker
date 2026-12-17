import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

for (const delivered of [true, false]) {
  test(`reconciles a linked cancellation on reload when the request ${delivered ? 'reached' : 'did not reach'} the server`, async ({ page }, info) => {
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
    const daily = await page.request.get('/api/habits/marks')
    expect(daily.ok()).toBe(true)
    const day = (await daily.json()).day as string
    const yesterday = new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10)
    const tag = randomUUID().slice(0, 8)
    const title = `Комплекс ${tag}`
    const linkedTitle = `Связь ${tag}`
    const create = async (path: string, data: object) => {
      const result = await page.request.post(path, { headers, data: { operation_id: randomUUID(), ...data } })
      expect(result.ok(), path).toBe(true)
      return (await result.json()).result_id as string
    }
    const exercise = await create('/api/activity/exercises', { name: `Шаг ${tag}`, kind: 'check' })
    const routine = await create('/api/activity/routines', { name: title, items: [{ exercise_id: exercise }] })
    const linked = await create('/api/habits', { name: linkedTitle, kind: 'check' })
    const manual = await create('/api/habits', { name: title, kind: 'check' })
    await create(`/api/habits/${manual}/marks`, { day, status: 'not_done', expected_revision: 0 })
    const other = await create('/api/activity/routine-completions', { routine_id: routine, day: yesterday })
    const original = await create('/api/activity/routine-completions', { routine_id: routine, habit_id: linked, day })
    await page.reload()

    const card = page.getByRole('list', { name: 'Сохранённые комплексы' }).getByRole('listitem')
      .filter({ has: page.getByText(title, { exact: true }) })
    const habits = page.getByRole('list', { name: 'Список привычек на день' })
    const status = (name: string) => habits.getByRole('listitem')
      .filter({ has: page.getByText(name, { exact: true }) }).getByRole('status')
    const remove = card.getByRole('button', { name: 'Снять отметку комплекса', exact: true })
    const available = card.getByRole('button', { name: 'Отметить выполнение комплекса', exact: true })
    const confirm = card.getByRole('button', { name: 'Подтвердить снятие', exact: true })
    const retry = card.getByRole('button', { name: 'Повторить снятие отметки комплекса', exact: true })
    const activate = async () => {
      await remove.click()
      if (info.project.name === 'phone') await confirm.tap()
      else await confirm.press('Enter')
    }
    const check = async (active: boolean) => {
      await expect(active ? remove : available).toBeEnabled()
      await expect(status(linkedTitle)).toHaveText(active ? 'Выполнено' : 'Нет записи')
      await expect(status(title)).toHaveText('Не выполнено')
      await expect(date).toHaveValue(day)
      await expect(retry).toHaveCount(0)
    }
    await card.getByText(title, { exact: true }).click()
    await check(true)

    const attempts: Array<{ operation_id: string; completion_id: string; expected_revision: number }> = []
    const writes: string[] = []
    page.on('request', request => {
      const { pathname } = new URL(request.url())
      if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
        writes.push(`${request.method()} ${pathname}`)
      }
    })
    await page.route('**/api/activity/routine-completions/cancel', async route => {
      attempts.push(route.request().postDataJSON())
      if (attempts.length > 1) return route.continue()
      if (delivered) {
        const response = await route.fetch()
        expect(response.ok()).toBe(true)
        expect(await response.json()).toMatchObject({ result_id: original, replayed: false })
      }
      await route.abort('failed')
    })
    const cancelRequest = 'POST /api/activity/routine-completions/cancel'
    await activate()
    await expect(card.getByRole('alert')).toContainText('Не удалось подтвердить снятие')
    expect(writes).toEqual([cancelRequest])
    expect(attempts).toEqual([{ operation_id: expect.any(String), completion_id: original, expected_revision: 1 }])

    await page.reload()
    await card.getByText(title, { exact: true }).click()
    await check(!delivered)
    expect(writes).toEqual([cancelRequest])
    expect(attempts).toHaveLength(1)

    if (!delivered) {
      await activate()
      await check(false)
      expect(writes).toEqual([cancelRequest, cancelRequest])
      expect(attempts[1]).toEqual({ operation_id: expect.any(String), completion_id: original, expected_revision: 1 })
    }
    const readDay = (value: string) => page.request.get(`/api/activity/routines/${routine}/completion?day=${value}`)
    const selected = await readDay(day)
    expect(selected.ok()).toBe(true)
    expect(await selected.json()).toMatchObject({ completion: null })
    const adjacent = await readDay(yesterday)
    expect(adjacent.ok()).toBe(true)
    expect(await adjacent.json()).toMatchObject({ completion: { id: other, revision: 1 } })
  })
}
