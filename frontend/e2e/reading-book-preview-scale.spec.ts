import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps book volume and period pages readable beside a long title at 320px with doubled text', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Мои книги', exact: true })).toBeVisible()

  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token }
  const create = async (path: string, data: object) => {
    const response = await page.request.post(path, { headers, data: { operation_id: randomUUID(), ...data } })
    expect(response.ok(), path).toBe(true)
    return (await response.json()).result_id as string
  }
  // The desktop and phone projects write to one disposable database.
  const month = info.project.name === 'phone' ? '10' : '04'
  const day = `1982-${month}-21`
  const bookTitle = `Сверхдлинноенеразрывноеназваниеповествования ${randomUUID().slice(0, 8)}`
  const author = 'Тестовый автор'
  const bookId = await create('/api/books', { title: bookTitle, author, total_pages: 384, status: 'reading' })
  await create('/api/reading', { book_id: bookId, day: `1982-${month}-04`, pages: 19 })
  await create('/api/reading', { book_id: bookId, day, pages: 47 })

  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  await date.fill(day)
  const summary = page.getByRole('region', { name: 'Сводка чтения', exact: true })
  await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
  await summary.getByRole('button', { name: 'Итоги по книгам', exact: true }).click()
  const list = summary.getByRole('list', { name: 'Страницы по книгам за период', exact: true })
  const bookButton = page.getByRole('button', { name: `Карточка книги: ${bookTitle} · ${author}`, exact: true })
  const row = list.getByRole('listitem').filter({ has: bookButton })
  const toggle = row.getByRole('button')
  const periodPages = row.getByText('47 стр.', { exact: true })
  const volumeLabel = row.getByText('Страниц в книге', { exact: true })
  const volume = row.getByText('384', { exact: true })
  await expect(periodPages).toBeVisible()
  await expect(volumeLabel).toHaveCount(0)

  const fontSize = () => periodPages.evaluate(element => parseFloat(getComputedStyle(element).fontSize))
  const original = await fontSize()
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  expect(await fontSize()).toBeCloseTo(original * 2)
  if (info.project.name === 'phone') await toggle.tap()
  else await toggle.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(volumeLabel).toBeVisible()
  await expect(volume).toBeVisible()
  await expect(periodPages).toBeVisible()

  for (const target of [toggle, periodPages, volumeLabel, volume]) {
    expect(await target.evaluate(element => {
      const row = element.closest('li')!.getBoundingClientRect()
      const box = element.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(element)
      const glyphs = Array.from(range.getClientRects()).filter(rect => rect.width > 0)
      return glyphs.length > 0 && glyphs.every(rect =>
        rect.left >= Math.max(0, box.left, row.left) - 1
        && rect.right <= Math.min(document.documentElement.clientWidth, box.right, row.right) + 1
        && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1)
    })).toBe(true)
  }
  const titleBox = await toggle.boundingBox()
  const pagesBox = await periodPages.boundingBox()
  expect(titleBox!.x + titleBox!.width).toBeLessThanOrEqual(pagesBox!.x)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await expect(date).toHaveValue(day)
  await expect(summary.getByRole('button', { name: '7 дней', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(summary.getByText('Всего: 47 стр.', { exact: true })).toBeVisible()
  expect(writes).toEqual([])
})
