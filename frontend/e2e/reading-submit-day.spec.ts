import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test.use({ timezoneId: 'America/Los_Angeles' })

test('shows the Moscow destination for new pages before writing them', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()

  const title = `Дата записи ${randomUUID().slice(0, 8)}`
  const author = 'Автор тестовой книги'
  const bookLabel = `${title} · ${author}`
  await page.getByLabel('Название', { exact: true }).fill(title)
  await page.getByLabel('Автор', { exact: true }).fill(author)
  await page.getByRole('button', { name: 'Добавить книгу', exact: true }).click()

  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const day = journal.getByLabel('День чтения по Москве', { exact: true })
  const yesterday = journal.getByRole('button', { name: 'Вчера', exact: true })
  const book = journal.getByLabel('Книга', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц')
  const save = journal.getByRole('button', { name: 'Записать страницы', exact: true })
  const destination = journal.locator('#reading-submit-day time')
  const totals = journal.getByRole('list', { name: 'Страницы по книгам' })
  const posts: { day: string; book_id: string; pages: number }[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/reading' && request.method() === 'POST') {
      posts.push(request.postDataJSON())
    }
  })
  await book.selectOption({ label: bookLabel })
  const bookId = await book.inputValue()
  await pages.fill('13')
  const today = await day.inputValue()

  await expect(destination).toHaveAttribute('datetime', today)
  if (info.project.name === 'phone') await yesterday.tap()
  else await yesterday.press('Enter')
  await expect(day).not.toHaveValue(today)
  const precedingDay = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
  await expect(destination).toHaveAttribute('datetime', precedingDay)
  await expect(save).toHaveAccessibleDescription(`День записи по Москве: ${precedingDay.split('-').reverse().join('.')}.`)

  const historicalDay = info.project.name === 'phone' ? '1996-07-31' : '1996-12-31'
  await day.fill(historicalDay)
  await expect(destination).toHaveAttribute('datetime', historicalDay)
  await expect(save).toHaveAccessibleDescription(`День записи по Москве: ${historicalDay.split('-').reverse().join('.')}.`)
  await destination.scrollIntoViewIfNeeded()
  const bounds = await destination.boundingBox()
  expect(bounds).not.toBeNull()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320)
  await expect(pages).toHaveValue('13')
  await expect(book).toHaveValue(bookId)
  expect(posts).toEqual([])

  if (info.project.name === 'phone') await save.tap()
  else await save.press('Enter')
  await expect(journal.getByText('Страницы записаны.', { exact: true })).toBeVisible()
  expect(posts).toEqual([expect.objectContaining({ day: historicalDay, book_id: bookId, pages: 13 })])
  await expect(totals.getByText(`${bookLabel}: 13 стр.`, { exact: true })).toBeVisible()
  await yesterday.click()
  await expect(destination).toHaveAttribute('datetime', precedingDay)
  await expect(totals.getByText(`${bookLabel}: 13 стр.`, { exact: true })).toHaveCount(0)
})
