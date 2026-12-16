import { randomUUID } from 'node:crypto'
import { expect, test, type Locator } from '@playwright/test'

test('keeps saved quantity controls usable at 320px with doubled text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  await expect(day).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const today = await day.inputValue()

  const name = `Заметки ${randomUUID().slice(0, 5)}`
  const create = page.getByRole('region', { name: 'Новая привычка', exact: true })
  await create.getByLabel('Название', { exact: true }).fill(name)
  await create.getByLabel('Как отслеживать').selectOption('quantity')
  await create.getByLabel('Единица измерения').fill('строки')
  await create.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
  const card = page.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
  await expect(card).toBeVisible()

  await page.reload()
  const amount = card.getByLabel('Количество (строки)', { exact: true })
  const record = card.getByRole('button', { name: 'Записать количество', exact: true })
  await expect(record).toBeEnabled()
  const normal = await amount.evaluate(el => parseFloat(getComputedStyle(el).fontSize))
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  expect(await amount.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(normal * 2)

  async function checkLayout(control: Locator) {
    await expect(control).toBeVisible()
    expect(await control.evaluate(el => {
      const box = el.getBoundingClientRect()
      const parent = el.closest('.habit-list > li')
      if (!parent) return false
      const card = parent.getBoundingClientRect()
      return box.left >= card.left - 1 && box.right <= card.right + 1
        && card.left >= 0 && card.right <= document.documentElement.clientWidth + 1
    })).toBe(true)
  }
  async function checkPage() {
    expect(await page.evaluate(() =>
      document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  }

  await checkPage()
  for (const control of [amount, record, card.getByText('Количество · строки', { exact: true })]) {
    await checkLayout(control)
  }
  await amount.fill('3,25')
  await amount.press('Tab')
  await expect(record).toBeFocused()
  await record.press('Enter')
  await expect(card.getByRole('status')).toHaveText('За день: 3,25 строки')
  await card.getByText('Записи за день (1)', { exact: true }).press('Enter')
  const edit = card.getByRole('button', { name: 'Исправить запись: 3,25 строки', exact: true })
  await checkLayout(edit)
  await edit.press('Enter')
  await checkLayout(card.getByLabel('Исправленное количество (строки)', { exact: true }))
  await checkLayout(card.getByRole('button', { name: 'Сохранить исправление', exact: true }))
  await checkPage()
  await card.getByRole('button', { name: 'Отмена', exact: true }).press('Enter')
  await expect(edit).toBeFocused()
  await expect(card.getByRole('status')).toHaveText('За день: 3,25 строки')
  await expect(day).toHaveValue(today)
})
