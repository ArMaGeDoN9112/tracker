import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps unit examples and controls usable with a 40-character unit at doubled text', async ({ page }) => {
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
  const description = form.getByLabel('Описание (необязательно)', { exact: true })
  const submit = form.getByRole('button', { name: 'Добавить привычку', exact: true })
  const customUnit = 'сверхдлиннаяединица'.repeat(3).slice(0, 40)

  async function checkLayout() {
    expect(await page.evaluate(() =>
      document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    for (const control of [kind, unit, hint, description, submit]) {
      await expect(control).toBeVisible()
      expect(await control.evaluate(element => {
        const box = element.getBoundingClientRect()
        const formBox = element.closest('form')?.getBoundingClientRect()
        return formBox !== undefined && box.width > 0 && box.left >= formBox.left - 1
          && box.right <= formBox.right + 1 && box.left >= 0
          && box.right <= document.documentElement.clientWidth + 1
      })).toBe(true)
    }
  }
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
  await unit.fill(customUnit)
  await expect(unit).toHaveValue(customUnit)
  await checkLayout()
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
  await expect(unit).toHaveValue(customUnit)
  await expect(unit).toHaveAccessibleDescription(copy)
  expect(writes).toEqual([])

  const name = `Заметки ${randomUUID().slice(0, 8)}`
  await form.getByLabel('Название', { exact: true }).fill(name)
  await unit.press('Tab')
  await expect(description).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(submit).toBeFocused()
  await checkLayout()
  await submit.press('Enter')
  const card = page.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
  const savedUnit = card.getByText(`Количество · ${customUnit}`, { exact: true })
  await expect(savedUnit).toBeVisible()
  expect(await page.evaluate(() =>
    document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await expect(hint).toHaveCount(0)
  await expect(day).toHaveValue(before)
  await page.reload()
  await expect(savedUnit).toBeVisible()
  await expect(day).toHaveValue(before)
  expect(writes).toEqual(['POST /api/habits'])
})
