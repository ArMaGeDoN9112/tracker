import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('explains catalogue filter scope without changing the journal options or draft', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const form = page.getByRole('region', { name: 'Новая книга' })
  const catalog = page.getByRole('region', { name: 'Мои книги' })
  const list = catalog.getByRole('list', { name: 'Список книг' })
  const picker = journal.getByLabel('Книга', { exact: true })
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц')
  const title = `Каталог ${randomUUID().slice(0, 8)}`
  const day = phone ? '1976-10-12' : '1976-04-12'
  const first = `${title} · Альфа`
  const second = `${title} · Бета`
  const card = (label: string) => list.getByRole('button', { name: `К записи чтения: ${label}`, exact: true })
  for (const [author, status, label] of [['Альфа', 'reading', first], ['Бета', 'finished', second]]) {
    await form.getByLabel('Название', { exact: true }).fill(title)
    await form.getByLabel('Автор', { exact: true }).fill(author)
    await form.getByLabel('Статус', { exact: true }).selectOption(status)
    await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await expect(card(label)).toBeVisible()
  }
  await date.fill(day)
  const [bookId] = await picker.selectOption({ label: first })
  await pages.fill('18')
  const dateHint = 'Выбор книги не меняет дату журнала.'
  const scopeText = 'Фильтр по статусу действует только в каталоге. Здесь можно выбрать книгу с любым статусом.'
  const scopeHint = journal.getByText(scopeText, { exact: true })
  const hint = journal.getByText('Фильтры каталога скрывают выбранную книгу. В журнале она по-прежнему выбрана.', { exact: true })
  await expect(hint).toHaveCount(0)
  await expect(scopeHint).toHaveCount(0)
  const options = await picker.locator('option').allTextContents()
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(path)
  })

  const search = catalog.getByLabel('Поиск по названию или автору', { exact: true })
  const status = catalog.getByLabel('Фильтр по статусу', { exact: true })
  await search.fill('Бета')
  await expect(card(first)).toHaveCount(0)
  await expect(card(second)).toBeVisible()
  await expect(hint).toBeVisible()
  await expect(scopeHint).toHaveCount(0)
  await expect(picker).toHaveAccessibleDescription(/Автор выбранной книги: Альфа.*Фильтры каталога скрывают/)
  await expect(picker).toHaveValue(bookId)
  expect(await picker.locator('option').allTextContents()).toEqual(options)

  await search.fill(title)
  await expect(card(first)).toBeVisible()
  await expect(hint).toHaveCount(0)
  await status.selectOption('reading')
  await expect(card(first)).toBeVisible()
  await expect(card(second)).toHaveCount(0)
  await expect(hint).toHaveCount(0)
  await expect(scopeHint).toBeVisible()
  await expect(picker).toHaveAccessibleDescription(`Автор выбранной книги: Альфа ${scopeText} ${dateHint}`)
  await expect(picker).toHaveValue(bookId)
  expect(await picker.locator('option').allTextContents()).toEqual(options)

  await catalog.getByRole('button', { name: 'Сбросить фильтр по статусу', exact: true }).click()
  await expect(status).toBeFocused()
  await expect(search).toHaveValue(title)
  await expect(scopeHint).toHaveCount(0)
  await status.selectOption('finished')
  await expect(card(first)).toHaveCount(0)
  await expect(card(second)).toBeVisible()
  await expect(hint).toBeVisible()
  await expect(scopeHint).toBeVisible()
  await expect(picker).toHaveValue(bookId)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  const reset = catalog.getByRole('button', { name: 'Сбросить фильтры', exact: true })
  if (phone) await reset.tap()
  else await reset.press('Enter')
  await expect(search).toBeFocused()
  await expect(status).toHaveValue('all')
  await expect(card(first)).toBeVisible()
  await expect(hint).toHaveCount(0)
  await expect(scopeHint).toHaveCount(0)
  await expect(picker).toHaveValue(bookId)
  await expect(picker).toHaveAccessibleDescription(`Автор выбранной книги: Альфа ${dateHint}`)
  await expect(pages).toHaveValue('18')
  await expect(date).toHaveValue(day)
  expect(await picker.locator('option').allTextContents()).toEqual(options)
  expect(writes).toEqual([])
})
