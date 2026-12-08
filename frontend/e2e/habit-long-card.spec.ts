import { randomUUID } from 'node:crypto'
import { expect, test, type Locator } from '@playwright/test'

async function expectWithinViewport(control: Locator) {
  await expect(control).toBeVisible()
  expect(await control.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return rect.left >= 0 && rect.right <= document.documentElement.clientWidth
  })).toBe(true)
}

async function expectUnclippedText(text: Locator) {
  await expect(text).toBeVisible()
  expect(await text.evaluate(element => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const bounds = element.getBoundingClientRect()
    return Array.from(range.getClientRects()).every(rect =>
      rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1
      && rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1)
  })).toBe(true)
}

test('keeps long Cyrillic habit text and buttons usable at 320px before and after editing', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const unique = randomUUID().slice(0, 8)
  const original = 'Ж'.repeat(112) + unique
  const renamed = 'Щ'.repeat(112) + unique
  const description = 'Описание'.repeat(62) + 'Тест'
  const updatedDescription = 'Подробно'.repeat(62) + 'Итог'
  await page.getByLabel('Название', { exact: true }).fill(original)
  await page.getByLabel('Описание (необязательно)', { exact: true }).fill(description)
  await page.getByRole('button', { name: 'Добавить привычку', exact: true }).click()

  const list = page.getByRole('list', { name: 'Список привычек на день' })
  const card = (name: string) => list.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  const action = (name: string, label: string) => card(name).getByRole('button', { name: label, exact: true })
  const fit = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
  async function checkCard(name: string, details: string) {
    await expectUnclippedText(card(name).getByText(name, { exact: true }))
    await expectUnclippedText(card(name).getByText(details, { exact: true }))
    await expectWithinViewport(action(name, `Изменить карточку: ${name}`))
    await expectWithinViewport(action(name, 'Выполнено'))
    await expectWithinViewport(action(name, 'Не выполнено'))
    expect(await fit()).toBe(true)
  }

  await checkCard(original, description)
  await action(original, 'Выполнено').click()
  await expect(card(original).getByRole('status')).toHaveText('Выполнено')
  await action(original, `Изменить карточку: ${original}`).click()
  const editor = page.getByRole('form', { name: 'Редактирование карточки привычки' })
  const nameInput = editor.getByLabel('Название привычки', { exact: true })
  const descriptionInput = editor.getByLabel('Описание привычки (необязательно)', { exact: true })
  await expect(nameInput).toHaveValue(original)
  await expect(descriptionInput).toHaveValue(description)
  await nameInput.fill(renamed)
  await descriptionInput.fill(updatedDescription)
  const save = editor.getByRole('button', { name: 'Сохранить карточку', exact: true })
  await expectWithinViewport(save)
  await expectWithinViewport(editor.getByRole('button', { name: 'Отменить правку', exact: true }))
  expect(await fit()).toBe(true)
  await save.click()
  await checkCard(renamed, updatedDescription)
  await expect(card(original)).toHaveCount(0)
  await expect(card(renamed).getByRole('status')).toHaveText('Выполнено')
  await action(renamed, 'Не выполнено').click()
  await expect(card(renamed).getByRole('status')).toHaveText('Не выполнено')
})
