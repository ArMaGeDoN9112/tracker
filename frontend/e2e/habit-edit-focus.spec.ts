import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keyboard cancel returns to the second habit without submitting its draft', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const key = `Фокус ${randomUUID().slice(0, 8)}`
  const first = `${key} первая`
  const second = `${key} вторая`
  const list = page.getByRole('list', { name: 'Список привычек на день' })
  for (const name of [first, second]) {
    await page.getByLabel('Название', { exact: true }).fill(name)
    await page.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
    await expect(list.getByText(name, { exact: true })).toBeVisible()
  }
  await page.getByRole('searchbox', { name: 'Поиск привычки по названию' }).fill(key)
  await expect(list.getByRole('listitem')).toHaveCount(2)
  const edit = list.getByRole('button', { name: `Изменить карточку: ${second}`, exact: true })
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) writes.push(request.method())
  })

  await edit.press('Enter')
  const editor = page.getByRole('form', { name: 'Редактирование карточки привычки' })
  const field = editor.getByLabel('Название привычки', { exact: true })
  await expect(field).toBeFocused()
  await field.fill('Несохранённое название')
  await editor.getByRole('button', { name: 'Отменить правку', exact: true }).press('Space')
  await expect(editor).toHaveCount(0)
  await expect(edit).toBeFocused()
  await expect(list.getByText(second, { exact: true })).toBeVisible()
  await expect(list.getByText('Несохранённое название', { exact: true })).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(field).toHaveValue(second)
  await expect(field).toBeFocused()
  expect(writes).toEqual([])
})
