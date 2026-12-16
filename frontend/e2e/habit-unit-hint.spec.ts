import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps unit examples visible and described while entering a custom unit', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  await expect(day).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const before = await day.inputValue()

  const form = page.getByRole('region', { name: 'Новая привычка', exact: true })
  const kind = form.getByLabel('Как отслеживать')
  const unit = form.getByLabel('Единица измерения', { exact: true })
  const copy = 'Например: минуты, страницы, разы.'
  const hint = form.getByText(copy, { exact: true })
  const oldFont = await kind.evaluate(element => parseFloat(getComputedStyle(element).fontSize))
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  expect(await kind.evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeCloseTo(oldFont * 2)

  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${new URL(request.url()).pathname}`)
    }
  })
  await expect(kind).toHaveValue('check')
  await expect(hint).toHaveCount(0)
  await expect(unit).toHaveCount(0)
  await kind.selectOption('quantity')
  await kind.press('Tab')
  await expect(unit).toBeFocused()
  await expect(unit).toHaveValue('')
  await expect(unit).toHaveAccessibleDescription(copy)
  await unit.fill('строки')
  await expect(hint).toBeVisible()
  expect(await hint.evaluate(element => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const box = element.getBoundingClientRect()
    const lines = [...range.getClientRects()].filter(line => line.width > 0)
    return box.left >= 0 && box.right <= document.documentElement.clientWidth + 1
      && lines.length > 0 && lines.every(line => line.left >= box.left - 1 && line.right <= box.right + 1
        && line.top >= box.top - 1 && line.bottom <= box.bottom + 1)
  })).toBe(true)

  await kind.selectOption('check')
  await expect(hint).toHaveCount(0)
  await expect(unit).toHaveCount(0)
  await kind.selectOption('quantity')
  await expect(unit).toHaveValue('строки')
  await expect(unit).toHaveAccessibleDescription(copy)
  expect(writes).toEqual([])

  const name = `Заметки ${randomUUID().slice(0, 8)}`
  await form.getByLabel('Название', { exact: true }).fill(name)
  await form.getByRole('button', { name: 'Добавить привычку', exact: true }).press('Enter')
  const card = page.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
  await expect(card.getByText('Количество · строки', { exact: true })).toBeVisible()
  await expect(hint).toHaveCount(0)
  await expect(day).toHaveValue(before)
  expect(writes).toEqual(['POST /api/habits'])
})
