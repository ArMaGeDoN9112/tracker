import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('resets journal book search with the keyboard without losing the pinned draft', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()

  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const form = page.getByRole('region', { name: 'Новая книга' })
  const picker = journal.getByLabel('Книга', { exact: true })
  const mark = randomUUID().slice(0, 8)
  const title = `Синтетическое издание ${mark}`
  const authors = [`Лесов ${mark}`, `Речной ${mark}`]
  const labels = authors.map(author => `${title} · ${author}`)
  for (const [i, author] of authors.entries()) {
    await form.getByLabel('Название', { exact: true }).fill(title)
    await form.getByLabel('Автор', { exact: true }).fill(author)
    await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await expect(picker.getByRole('option', { name: labels[i], exact: true })).toHaveCount(1)
  }

  const search = journal.getByRole('searchbox', { name: 'Поиск книги для записи по названию или автору' })
  const clear = journal.getByRole('button', { name: 'Очистить поиск книги для записи', exact: true })
  const pinned = picker.locator('optgroup[label="Выбрана, но не совпадает с поиском"]')
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц')
  const empty = journal.getByText('За этот день записей чтения нет.', { exact: true })
  const day = phone ? '1969-06-22' : '1969-06-21'
  await date.fill(day)
  await expect(empty).toBeVisible()
  const [bookId] = await picker.selectOption({ label: labels[0] })
  await pages.fill('16')
  const originalOptions = await picker.locator('option').allTextContents()

  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  // Both a different match and a completely empty search must keep the original book pinned.
  for (const [query, key] of [[authors[1], 'Enter'], [`Нет книги ${mark}`, 'Space']]) {
    await search.fill(query)
    await expect(pinned).toHaveAttribute('label', 'Выбрана, но не совпадает с поиском')
    await expect(pinned.getByRole('option', { name: labels[0], exact: true })).toHaveCount(1)
    await expect(picker).toHaveValue(bookId)
    await expect(picker.getByRole('option', { name: labels[1], exact: true })).toHaveCount(key === 'Enter' ? 1 : 0)
    await expect(pages).toHaveValue('16')
    await expect(date).toHaveValue(day)
    await search.press('Tab')
    await expect(clear).toBeFocused()
    await page.keyboard.press(key)
    await expect(clear).toHaveCount(0)
    await expect(search).toHaveValue('')
    await expect(search).toBeFocused()
    await expect(pinned).toHaveCount(0)
    await expect(picker.locator('option')).toHaveText(originalOptions)
    await expect(picker).toHaveValue(bookId)
    await expect(pages).toHaveValue('16')
    await expect(date).toHaveValue(day)
    await expect(empty).toBeVisible()
    expect(writes).toEqual([])
  }
})
