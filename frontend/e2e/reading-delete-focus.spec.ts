import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps the filtered journal usable after confirming deletion with the keyboard', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const form = page.getByRole('region', { name: 'Новая книга' })
  const picker = journal.getByLabel('Книга', { exact: true })
  const suffix = randomUUID().slice(0, 8)
  const titles = [`Первая книга ${suffix}`, `Другая книга ${suffix}`]
  const author = 'Тестовый автор'
  const [book, other] = titles.map(title => `${title} · ${author}`)
  for (const title of titles) {
    await form.getByLabel('Название', { exact: true }).fill(title)
    await form.getByLabel('Автор', { exact: true }).fill(author)
    await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await expect(picker.getByRole('option', { name: `${title} · ${author}`, exact: true })).toHaveCount(1)
  }

  const day = phone ? '1972-11-14' : '1972-11-12'
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  await date.fill(day)
  await expect(journal.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  const pages = journal.getByLabel('Прочитано страниц')
  for (const [label, amount, total] of [[book, '3', 3], [book, '5', 8], [other, '7', 15], [book, '11', 26]] as const) {
    await picker.selectOption({ label })
    await pages.fill(amount)
    await journal.getByRole('button', { name: 'Записать страницы', exact: true }).click()
    await expect(journal.getByText(`За день: ${total} стр.`, { exact: true })).toBeVisible()
  }
  const adjacent = phone ? '1972-11-15' : '1972-11-13'
  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token }
  const adjacentReading = await page.request.post('/api/reading', { headers, data: {
    operation_id: randomUUID(), book_id: await picker.inputValue(), day: adjacent, pages: 19,
  } })
  expect(adjacentReading.ok()).toBe(true)
  await pages.fill('13')
  await journal.getByText('Отдельные записи (4)', { exact: true }).click()
  const filter = journal.getByLabel('Фильтр записей по книге', { exact: true })
  const [bookId] = await filter.selectOption({ label: book })
  const rows = journal.getByRole('list', { name: 'Записи чтения', exact: true }).locator('li > span')
  await expect(rows).toHaveText([`${book}: 11 стр.`, `${book}: 5 стр.`, `${book}: 3 стр.`])

  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  await journal.getByRole('button', { name: `Удалить запись чтения: ${book} (5 стр.)`, exact: true }).press('Enter')
  const confirm = journal.getByRole('group', { name: 'Подтверждение удаления записи чтения', exact: true })
  await expect(confirm.getByRole('button', { name: 'Отмена', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(confirm.getByRole('button', { name: 'Да, удалить запись чтения', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(journal.getByText('Запись чтения удалена.', { exact: true })).toBeVisible()
  await expect(journal.getByText('За день: 21 стр.', { exact: true })).toBeVisible()

  const summary = journal.getByText(`Отдельные записи (2 из 3): ${book}`, { exact: true })
  await expect(summary).toBeFocused()
  await expect(filter).toHaveValue(bookId)
  await expect(rows).toHaveText([`${book}: 11 стр.`, `${book}: 3 стр.`])
  await page.keyboard.press('Tab')
  await expect(filter).toBeFocused()
  const totals = journal.getByRole('list', { name: 'Страницы по книгам' })
  await expect(totals.getByText(`${book}: 14 стр.`, { exact: true })).toBeVisible()
  await expect(totals.getByText(`${other}: 7 стр.`, { exact: true })).toBeVisible()
  await expect(date).toHaveValue(day)
  await expect(pages).toHaveValue('13')
  expect(writes).toEqual([expect.stringMatching(/^POST \/api\/reading\/[^/]+\/delete$/)])
  // Keep the user's newly chosen focus if they leave the list before the response.
  await filter.selectOption('')
  let saved = false
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const deletionUrl = /\/api\/reading\/[^/]+\/delete$/
  await page.route(deletionUrl, async route => {
    const response = await route.fetch()
    saved = response.ok()
    await gate
    await route.fulfill({ response })
  }, { times: 1 })
  const confirmDeletion = async (label: string, count: number) => {
    await journal.getByRole('button', { name: `Удалить запись чтения: ${label} (${count} стр.)`, exact: true }).press('Enter')
    await expect(confirm.getByRole('button', { name: 'Отмена', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(confirm.getByRole('button', { name: 'Да, удалить запись чтения', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
  }
  try {
    await confirmDeletion(other, 7)
    await expect.poll(() => saved).toBe(true)
    const catalogueHeading = page.getByRole('heading', { name: 'Мои книги', exact: true })
    await catalogueHeading.focus()
    await expect(catalogueHeading).toBeFocused()
  } finally {
    release()
  }
  await expect(journal.getByText('За день: 14 стр.', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Мои книги', exact: true })).toBeFocused()

  await journal.getByText('Отдельные записи (2)', { exact: true }).click()
  await confirmDeletion(book, 11)
  await expect(journal.getByText('Отдельные записи (1)', { exact: true })).toBeFocused()
  const lastDelete = journal.getByRole('button', { name: `Удалить запись чтения: ${book} (3 стр.)`, exact: true })
  const emptyStatus = journal.getByRole('status').filter({
    hasText: 'Запись чтения удалена. За этот день больше нет записей.',
  })
  await lastDelete.press('Enter')
  await expect(confirm.getByRole('button', { name: 'Отмена', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(lastDelete).toBeFocused()
  await expect(journal.getByText('За день: 3 стр.', { exact: true })).toBeVisible()
  await expect(emptyStatus).toHaveCount(0)
  expect(writes).toHaveLength(3)
  await confirmDeletion(book, 3)
  await expect(emptyStatus).toBeVisible()
  await expect(journal.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  await expect(journal.getByRole('heading', { name: 'Записать чтение', exact: true })).toBeFocused()
  await date.fill(adjacent)
  await expect(journal.getByText('За день: 19 стр.', { exact: true })).toBeVisible()
  await expect(emptyStatus).toHaveCount(0)
  await date.fill(day)
  await expect(journal.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  await expect(emptyStatus).toHaveCount(0)
  expect(writes).toHaveLength(4)

})
