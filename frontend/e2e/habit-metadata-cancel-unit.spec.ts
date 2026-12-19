import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('canceling habit metadata keeps the unit, type and individual quantities', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  await expect(date).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const day = await date.inputValue()
  const name = `Синтетические страницы ${randomUUID().slice(0, 8)}`
  const create = page.getByRole('region', { name: 'Новая привычка', exact: true })
  await create.getByLabel('Название', { exact: true }).fill(name)
  await create.getByLabel('Как отслеживать', { exact: true }).selectOption('quantity')
  await create.getByLabel('Единица измерения', { exact: true }).fill('страниц')
  await create.getByRole('button', { name: 'Добавить привычку', exact: true }).click()

  const list = page.getByRole('list', { name: 'Список привычек на день' })
  const card = list.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  const amount = card.getByLabel('Количество (страниц)', { exact: true })
  const record = card.getByRole('button', { name: 'Записать количество', exact: true })
  for (const [value, total] of [['1,25', '1,25'], ['2,00', '3,25']]) {
    await amount.fill(value)
    await record.click()
    await expect(card.getByRole('status')).toHaveText(`За день: ${total} страниц`)
  }

  const details = card.getByText('Записи за день (2)', { exact: true })
  const edit = card.getByRole('button', { name: `Изменить карточку: ${name}`, exact: true })
  const editor = page.getByRole('form', { name: 'Редактирование карточки привычки' })
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(request.method())
    }
  })
  const saved = async () => {
    await expect(card.getByText('Количество · страниц', { exact: true })).toBeVisible()
    await expect(amount).toBeEnabled()
    await expect(card.getByRole('status')).toHaveText('За день: 3,25 страниц')
    for (const value of ['1,25', '2,00']) {
      await expect(card.getByRole('button', { name: `Исправить запись: ${value} страниц`, exact: true })).toBeVisible()
    }
    await expect(date).toHaveValue(day)
  }
  await details.click()
  await saved()
  await edit.press('Enter')
  await editor.getByLabel('Название привычки', { exact: true }).fill('Черновое название')
  await editor.getByLabel('Описание привычки (необязательно)', { exact: true }).fill('Черновое описание')
  await editor.getByRole('button', { name: 'Отменить правку', exact: true }).press('Space')
  await expect(editor).toHaveCount(0)
  await expect(edit).toBeFocused()
  await saved()
  await expect(list.getByText('Черновое название', { exact: true })).toHaveCount(0)
  await expect(list.getByText('Черновое описание', { exact: true })).toHaveCount(0)

  await page.reload()
  await date.fill(day)
  await details.click()
  await saved()
  expect(writes).toEqual([])
})
