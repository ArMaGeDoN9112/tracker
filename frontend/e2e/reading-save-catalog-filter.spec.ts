import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps a pending reading save tied to its book while the catalogue filter changes', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()

  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const catalogue = page.getByRole('region', { name: 'Мои книги' })
  const form = page.getByRole('region', { name: 'Новая книга' })
  const suffix = randomUUID().slice(0, 8)
  const reading = `Синтетическая книга ${suffix}`
  const finished = `Синтетический сборник ${suffix}`
  const author = 'Тестовый автор'
  const readingLabel = `${reading} · ${author}`
  const picker = journal.getByLabel('Книга', { exact: true })
  for (const [title, status] of [[reading, 'reading'], [finished, 'finished']]) {
    await form.getByLabel('Название', { exact: true }).fill(title)
    await form.getByLabel('Автор', { exact: true }).fill(author)
    await form.getByLabel('Статус', { exact: true }).selectOption(status)
    await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await expect(picker.getByRole('option', { name: `${title} · ${author}`, exact: true })).toHaveCount(1)
  }

  const statusFilter = catalogue.getByLabel('Фильтр по статусу', { exact: true })
  const cards = catalogue.getByRole('list', { name: 'Список книг' })
  await catalogue.getByLabel('Поиск по названию или автору', { exact: true }).fill(suffix)
  await statusFilter.selectOption('reading')
  await expect(cards.locator('strong')).toHaveText([reading])

  const day = phone ? '1974-04-04' : '1974-04-03'
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц')
  await date.fill(day)
  await expect(journal.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  const [bookId] = await picker.selectOption({ label: readingLabel })
  await pages.fill('11')

  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  let serverResult: { status: number; body: unknown } | undefined
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route(/\/api\/reading$/, async route => {
    const request = route.request()
    if (request.method() !== 'POST') return route.continue()
    const response = await route.fetch()
    serverResult = { status: response.status(), body: request.postDataJSON() }
    // Hold only the acknowledgement; the real test backend has already saved the entry.
    await gate
    await route.fulfill({ response })
  })
  try {
    await journal.getByRole('button', { name: 'Записать страницы', exact: true }).click()
    await expect.poll(() => serverResult).toEqual({
      status: 200, body: { operation_id: expect.any(String), book_id: bookId, day, pages: 11 },
    })
    await statusFilter.selectOption('finished')
    await expect(cards.locator('strong')).toHaveText([finished])
    await expect(journal.getByRole('button', { name: 'Сохраняем…', exact: true })).toBeDisabled()
    await expect(picker).toHaveValue(bookId)
    await expect(date).toHaveValue(day)
    await expect(pages).toHaveValue('11')
  } finally {
    release()
  }

  await expect(journal.getByText('Страницы записаны.', { exact: true })).toBeVisible()
  await expect(journal.getByText('За день: 11 стр.', { exact: true })).toBeVisible()
  await expect(journal.getByRole('list', { name: 'Страницы по книгам' }).getByRole('listitem'))
    .toHaveText([`${readingLabel}: 11 стр.`])
  await journal.getByText('Отдельные записи (1)', { exact: true }).click()
  await expect(journal.getByRole('list', { name: 'Записи чтения', exact: true }).locator('li > span'))
    .toHaveText([`${readingLabel}: 11 стр.`])
  await expect(statusFilter).toHaveValue('finished')
  await expect(cards.locator('strong')).toHaveText([finished])
  await expect(picker).toHaveValue(bookId)
  await expect(date).toHaveValue(day)
  await expect(pages).toHaveValue('')
  expect(writes).toEqual(['POST /api/reading'])
})
