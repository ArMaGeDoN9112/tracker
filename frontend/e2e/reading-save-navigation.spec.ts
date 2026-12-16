import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps an unconfirmed reading save on its original day across section navigation', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()

  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const form = page.getByRole('region', { name: 'Новая книга' })
  const title = `Синтетическое издание ${randomUUID().slice(0, 8)}`
  const author = 'Тестовый автор'
  const bookLabel = `${title} · ${author}`
  await form.getByLabel('Название', { exact: true }).fill(title)
  await form.getByLabel('Автор', { exact: true }).fill(author)
  await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()

  const originalDay = phone ? '1973-05-04' : '1973-05-02'
  const otherDay = phone ? '1973-05-05' : '1973-05-03'
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const book = journal.getByLabel('Книга', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц')
  const empty = journal.getByText('За этот день записей чтения нет.', { exact: true })
  await date.fill(originalDay)
  await expect(empty).toBeVisible()
  const [bookId] = await book.selectOption({ label: bookLabel })
  await pages.fill('17')

  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  let committed: { status: number; body: unknown } | undefined
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route(/\/api\/reading$/, async route => {
    if (route.request().method() !== 'POST') return route.continue()
    const response = await route.fetch()
    committed = { status: response.status(), body: route.request().postDataJSON() }
    // The test backend has persisted the entry; only the browser's acknowledgement waits.
    await gate
    await route.fulfill({ response })
  })
  try {
    await journal.getByRole('button', { name: 'Записать страницы', exact: true }).click()
    await expect.poll(() => committed).toEqual({
      status: 200, body: { operation_id: expect.any(String), book_id: bookId, day: originalDay, pages: 17 },
    })
    await page.getByRole('link', { name: 'Привычки', exact: true }).click()
    await expect(journal).toHaveCount(0)
    const habitsDate = page.getByLabel('День по Москве:', { exact: true })
    const readingCard = page.getByRole('region', { name: 'Чтение', exact: true })
    await expect(habitsDate).toHaveValue(originalDay)
    await habitsDate.fill(otherDay)
    await expect(readingCard.getByRole('status')).toHaveText('Нет записи')
    await readingCard.getByRole('link', { name: 'Открыть книги', exact: true }).click()

    await expect(date).toHaveValue(originalDay)
    await expect(date).toBeDisabled()
    await expect(book).toHaveValue(bookId)
    await expect(pages).toHaveValue('17')
    await expect(journal.getByRole('button', { name: 'Сохраняем…', exact: true })).toBeDisabled()
    await expect(journal.getByText('Страницы записаны.', { exact: true })).toHaveCount(0)
  } finally {
    release()
  }

  await expect(date).toHaveValue(otherDay)
  await expect(date).toBeEnabled()
  await expect(pages).toHaveValue('')
  await expect(empty).toBeVisible()
  await date.fill(originalDay)
  await expect(journal.getByText('За день: 17 стр.', { exact: true })).toBeVisible()
  await journal.getByText('Отдельные записи (1)', { exact: true }).click()
  await expect(journal.getByRole('list', { name: 'Записи чтения', exact: true }).locator('li > span'))
    .toHaveText([`${bookLabel}: 17 стр.`])
  expect(writes).toEqual(['POST /api/reading'])
})
