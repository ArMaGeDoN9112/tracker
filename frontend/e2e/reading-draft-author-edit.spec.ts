import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps unsaved pages on the same book when its author stops matching the journal search', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()

  const token = randomUUID().slice(0, 8)
  const title = `Две одинаковые книги ${token}`
  const oldQuery = `Север ${token}`
  const oldAuthor = `${oldQuery} Первый`
  const otherAuthor = `${oldQuery} Второй`
  const newAuthor = `Восток ${token}`
  const day = phone ? '1973-05-04' : '1973-03-04'
  const journal = page.getByRole('region', { name: 'Записать чтение', exact: true })
  const catalogue = page.getByRole('region', { name: 'Мои книги', exact: true })
  const form = page.getByRole('region', { name: 'Новая книга', exact: true })
  const picker = journal.getByLabel('Книга', { exact: true })
  const count = journal.getByText(/^Найдено книг:/)
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц', { exact: true })
  const search = journal.getByLabel('Поиск книги для записи по названию или автору', { exact: true })
  const label = (author: string) => `${title} · ${author}`
  const ids: string[] = []
  for (const author of [oldAuthor, otherAuthor]) {
    await form.getByLabel('Название', { exact: true }).fill(title)
    await form.getByLabel('Автор', { exact: true }).fill(author)
    await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    ids.push(...await picker.selectOption({ label: label(author) }))
  }
  expect(ids).toHaveLength(2)
  expect(ids[0]).not.toBe(ids[1])
  await date.fill(day)
  await picker.selectOption(ids[0])
  await pages.fill('17')
  await search.fill(oldQuery)
  await expect(count).toHaveText(/^Найдено книг: 2 из .+\.$/)
  const readDay = async () => {
    const response = await page.request.get(`/api/reading?day=${day}`)
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const before = await readDay()
  expect(before).toMatchObject({ day, entries: [], total_pages: 0 })
  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(pathname)
  })

  const card = catalogue.getByRole('listitem').filter({ has: page.getByText(oldAuthor, { exact: true }) })
  await card.getByRole('button', { name: `Изменить карточку: ${title}`, exact: true }).click()
  await card.getByLabel('Автор книги', { exact: true }).fill(newAuthor)
  const save = card.getByRole('button', { name: 'Сохранить карточку', exact: true })
  if (phone) await save.tap()
  else await save.press('Enter')
  await expect(catalogue.getByText('Карточка книги сохранена.', { exact: true })).toBeVisible()

  await expect(search).toHaveValue(oldQuery)
  await expect(count).toHaveText(/^Найдено книг: 1 из .+\.$/)
  const pinned = picker.locator('optgroup[label="Выбрана, но не совпадает с поиском"]')
  await expect(pinned.locator('option:checked')).toHaveText(label(newAuthor))
  await expect(picker).toHaveValue(ids[0])
  await expect(picker.getByRole('option', { name: label(otherAuthor), exact: true })).toHaveAttribute('value', ids[1])
  await expect(journal.locator('#reading-selected-author')).toHaveText(`Автор выбранной книги: ${newAuthor}`)
  await expect(pages).toHaveValue('17')
  await expect(date).toHaveValue(day)

  await search.fill(newAuthor)
  await expect(pinned).toHaveCount(0)
  await expect(count).toHaveText(/^Найдено книг: 1 из .+\.$/)
  await expect(picker.getByRole('option', { name: label(otherAuthor), exact: true })).toHaveCount(0)
  await expect(picker.getByRole('option', { name: label(newAuthor), exact: true })).toHaveCount(1)
  await expect(picker).toHaveValue(ids[0])
  await expect(pages).toHaveValue('17')
  await expect(date).toHaveValue(day)
  expect(await readDay()).toEqual(before)
  expect(writes).toEqual([`/api/books/${ids[0]}/metadata`])
})
