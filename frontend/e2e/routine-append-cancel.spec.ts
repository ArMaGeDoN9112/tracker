import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('canceling an unsaved exercise keeps the saved complex and its revision after reload', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  await expect(date).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const unique = randomUUID().slice(0, 8)
  const name = `Комплекс на проверку отмены ${unique}`
  const currentName = `Исходное упражнение ${unique}`
  const draftName = `Упражнение из черновика ${unique}`
  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token }
  const api = '/api/activity'
  async function create(path: string, data: Record<string, unknown>) {
    const response = await page.request.post(`${api}/${path}`, { headers, data: { operation_id: randomUUID(), ...data } })
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const original = await create('exercises', { name: currentName, kind: 'time' })
  const addition = await create('exercises', { name: draftName, kind: 'time' })
  const items = [{ exercise_id: original, planned_count: 30 }]
  const id = await create('routines', { name, items })
  async function readRoutine() {
    const response = await page.request.get(`${api}/routines`)
    expect(response.ok()).toBe(true)
    return (await response.json()).find((row: { id: string }) => row.id === id)
  }
  const before = await readRoutine()
  expect(before).toMatchObject({ id, revision: 1, items })
  await page.reload()

  const list = page.getByRole('list', { name: 'Сохранённые комплексы', exact: true })
  const card = list.locator('details').filter({ has: page.getByText(name, { exact: true }) })
  const heading = card.locator(':scope > summary')
  const rows = card.getByRole('list', { name: 'Текущий состав комплекса' }).getByRole('listitem')
  const add = card.getByRole('button', { name: 'Добавить упражнение', exact: true })
  const form = card.getByRole('form', { name: 'Добавление упражнения' })
  const select = form.getByLabel('Упражнение из каталога')
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(`${request.method()} ${path}`)
  })

  await heading.click()
  await expect(rows).toHaveText([`${currentName} · 30 сек`])
  await add.click()
  await select.selectOption(addition)
  await expect(select).toHaveValue(addition)
  const plan = form.getByLabel('План 2 (сек, необязательно)', { exact: true })
  await plan.fill('19')
  await expect(plan).toHaveValue('19')
  await expect(form.getByRole('button', { name: 'Сохранить добавление', exact: true })).toBeEnabled()
  const cancel = form.getByRole('button', { name: 'Отменить добавление', exact: true })
  if (phone) await cancel.tap()
  else await cancel.press('Enter')
  await expect(form).toHaveCount(0)
  await expect(add).toBeFocused()
  await expect(rows).toHaveText([`${currentName} · 30 сек`])
  expect(await readRoutine()).toEqual(before)

  await page.reload()
  await heading.click()
  await expect(rows).toHaveText([`${currentName} · 30 сек`])
  await add.click()
  await expect(select).toHaveValue('')
  await select.selectOption(addition)
  await expect(plan).toHaveValue('')
  await cancel.click()
  await expect(form).toHaveCount(0)
  expect(await readRoutine()).toEqual(before)
  expect(writes).toEqual([])
})
