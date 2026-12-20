import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('highlights only literal author matches without changing names, catalogue order or keyboard actions', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const catalogue = page.getByRole('region', { name: 'Мои книги' })
  const cards = catalogue.getByRole('list', { name: 'Список книг', exact: true })
  const form = page.getByRole('region', { name: 'Новая книга' })
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const suffix = randomUUID().slice(0, 8)
  const title = `Одинаковое название ${suffix}`
  const word = `Ёлкин-${suffix}`
  const authors = [`Анна ${word} Младшая`, `Борис ${word} Старший`, `Вера ${word.normalize('NFD')}`, `Другой автор ${suffix}`]
  const titles = [title, title, title, `О книге ${word}`]
  const labels = authors.map((author, index) => `К записи чтения: ${titles[index]} · ${author}`)

  for (const [index, author] of authors.entries()) {
    await form.getByLabel('Название', { exact: true }).fill(titles[index])
    await form.getByLabel('Автор', { exact: true }).fill(author)
    await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await expect(cards.getByRole('button', { name: labels[index], exact: true })).toBeVisible()
  }
  const authorText = cards.locator('li > span:nth-child(2)')
  const order = (await authorText.allTextContents()).filter(author => authors.includes(author))
  expect(order).toHaveLength(4)
  const search = catalogue.getByRole('searchbox', { name: 'Поиск по названию или автору' })
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(request.method())
    }
  })
  await search.fill(`  ${word.toUpperCase()}  `)
  await expect(cards.getByRole('listitem')).toHaveCount(4)
  await expect(authorText).toHaveText(order)
  for (const [index, author] of authors.entries()) {
    const action = page.getByRole('button', { name: labels[index], exact: true })
    const row = cards.getByRole('listitem').filter({ has: action })
    await expect(row.locator(':scope > span:nth-child(2)')).toHaveText(author)
    const mark = row.locator('mark')
    if (index < 2) await expect(mark).toHaveText(word)
    else await expect(mark).toHaveCount(0)
  }

  const useSecond = cards.getByRole('button', { name: labels[1], exact: true })
  await useSecond.focus()
  await page.keyboard.press('Enter')
  await expect(journal.getByLabel('Прочитано страниц', { exact: true })).toBeFocused()
  await expect(journal.getByLabel('Книга', { exact: true }).locator('option:checked')).toHaveText(`${title} · ${authors[1]}`)
  await search.focus()
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(cards.locator('mark')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(writes).toEqual([])
})
