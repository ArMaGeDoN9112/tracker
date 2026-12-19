import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('Escape clears catalogue search only and keeps focus and the reading draft', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()

  const suffix = randomUUID().slice(0, 8)
  const reading = `Синтетический роман ${suffix}`
  const finished = `Синтетический сборник ${suffix}`
  const author = 'Тестовый автор'
  const form = page.getByRole('region', { name: 'Новая книга' })
  const catalogue = page.getByRole('region', { name: 'Мои книги' })
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const picker = journal.getByLabel('Книга', { exact: true })
  for (const [title, status] of [[reading, 'reading'], [finished, 'finished']]) {
    await form.getByLabel('Название', { exact: true }).fill(title)
    await form.getByLabel('Автор', { exact: true }).fill(author)
    await form.getByLabel('Статус', { exact: true }).selectOption(status)
    await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await expect(picker.getByRole('option', { name: `${title} · ${author}`, exact: true })).toHaveCount(1)
  }

  const search = catalogue.getByRole('searchbox', { name: 'Поиск по названию или автору' })
  const clear = catalogue.getByRole('button', { name: 'Очистить поиск', exact: true })
  const status = catalogue.getByLabel('Фильтр по статусу', { exact: true })
  const sort = catalogue.getByLabel('Порядок книг', { exact: true })
  const cards = catalogue.getByRole('list', { name: 'Список книг' })
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц')
  const day = phone ? '1966-10-12' : '1966-10-11'
  await date.fill(day)
  await expect(journal.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  const [bookId] = await picker.selectOption({ label: `${finished} · ${author}` })
  await pages.fill('14')
  await status.selectOption('reading')
  await sort.selectOption('title')

  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(request.method())
    }
  })
  await search.fill(finished)
  await expect(cards.getByText(reading, { exact: true })).toHaveCount(0)
  await expect(clear).toBeVisible()
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(clear).toHaveCount(0)
  await expect(cards.getByText(reading, { exact: true })).toBeVisible()
  await expect(cards.getByText(finished, { exact: true })).toHaveCount(0)

  await search.press('Escape')
  await expect(search).toBeFocused()
  await expect(status).toHaveValue('reading')
  await expect(sort).toHaveValue('title')
  await expect(picker).toHaveValue(bookId)
  await expect(date).toHaveValue(day)
  await expect(pages).toHaveValue('14')
  expect(writes).toEqual([])
})
