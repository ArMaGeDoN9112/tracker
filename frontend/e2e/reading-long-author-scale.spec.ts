import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('wraps the selected author without clipping the page input at doubled text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const journal = page.getByRole('region', { name: 'Записать чтение', exact: true })
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  await expect(date).toBeVisible()

  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token }
  const title = `Одинаковая книга ${randomUUID().slice(0, 8)}`
  const short = 'Другой автор'
  const long = 'Сверхдлиннаяфамилия'.repeat(5)
  const create = async (author: string) => {
    const response = await page.request.post('/api/books', { headers, data: {
      operation_id: randomUUID(), title, author, status: 'reading',
    } })
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const otherId = await create(short)
  const targetId = await create(long)

  await page.reload()
  const picker = journal.getByRole('combobox', { name: 'Книга', exact: true })
  const pages = journal.getByRole('textbox', { name: 'Прочитано страниц', exact: true })
  const hint = journal.locator('#reading-selected-author')
  const description = 'Выбор книги не меняет дату журнала.'
  const selectedDay = '1947-03-19'
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/(books|reading)(\/|$)/.test(path) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${path}`)
    }
  })
  await date.fill(selectedDay)
  await picker.selectOption(otherId)
  await expect(hint).toHaveText(`Автор выбранной книги: ${short}`)
  await pages.fill('12')

  const fontSize = () => hint.evaluate(element => parseFloat(getComputedStyle(element).fontSize))
  const original = await fontSize()
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  expect(await fontSize()).toBeCloseTo(original * 2)
  const target = picker.getByRole('option', { name: `${title} · ${long}`, exact: true })
  await expect(target).toHaveAttribute('value', targetId)
  await picker.selectOption({ label: `${title} · ${long}` })
  await expect(picker).toHaveValue(targetId)
  await expect(picker).toHaveAccessibleDescription(`Автор выбранной книги: ${long} ${description}`)
  await expect(hint).toHaveText(`Автор выбранной книги: ${long}`)
  expect(await hint.evaluate((element, author) => {
    const text = element.firstChild
    const start = text?.textContent?.indexOf(author) ?? -1
    if (!text || start < 0) return false
    const range = document.createRange()
    range.setStart(text, start)
    range.setEnd(text, start + author.length)
    const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0)
    const box = element.getBoundingClientRect()
    return new Set(rects.map(rect => rect.top)).size > 1 && rects.every(rect =>
      rect.left >= Math.max(0, box.left) - 1
      && rect.right <= Math.min(document.documentElement.clientWidth, box.right) + 1
      && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1)
  }, long)).toBe(true)
  await pages.scrollIntoViewIfNeeded()
  await expect(pages).toBeInViewport({ ratio: 1 })
  await expect(pages).toHaveValue('12')
  await pages.fill('13')
  await expect(pages).toHaveValue('13')
  await expect(date).toHaveValue(selectedDay)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  expect(writes).toEqual([])
})
