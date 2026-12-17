import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps the filtered book and its pages after editing the author of a namesake', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const catalogue = page.getByRole('region', { name: 'Мои книги' })
  const form = page.getByRole('region', { name: 'Новая книга', exact: true })
  const picker = journal.getByLabel('Книга', { exact: true })
  const day = phone ? '1976-10-19' : '1976-04-19'
  const title = `Один заголовок ${randomUUID().slice(0, 8)}`
  const first = `${title} · Автор Север`
  const second = `${title} · Автор Юг`
  const corrected = `${title} · Автор Восток`
  await journal.getByLabel('День чтения по Москве', { exact: true }).fill(day)
  const ids: string[] = []
  for (const [author, label, amount, total] of [['Автор Север', first, '7', 7], ['Автор Юг', second, '13', 20]] as const) {
    await form.getByLabel('Название', { exact: true }).fill(title)
    await form.getByLabel('Автор', { exact: true }).fill(author)
    await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await expect(picker.getByRole('option', { name: label, exact: true })).toHaveCount(1)
    ids.push(...await picker.selectOption({ label }))
    await journal.getByLabel('Прочитано страниц').fill(amount)
    await journal.getByRole('button', { name: 'Записать страницы', exact: true }).click()
    await expect(journal.getByText(`За день: ${total} стр.`, { exact: true })).toBeVisible()
  }
  expect(ids[0]).not.toBe(ids[1])
  const readDay = () => page.evaluate(async day => {
    const response = await fetch(`/api/reading?day=${encodeURIComponent(day)}`)
    if (!response.ok) throw new Error(`Reading day: ${response.status}`)
    return response.json()
  }, day)
  const before = await readDay()
  expect(before.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ book_id: ids[0], pages: 7 }),
    expect.objectContaining({ book_id: ids[1], pages: 13 }),
  ]))
  expect(before.entries).toHaveLength(2)

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(path)
  })
  const summary = page.getByRole('region', { name: 'Сводка чтения', exact: true })
  const filter = summary.getByLabel('Фильтр итогов по книге')
  const count = summary.getByText(/^Показано книг:/)
  const rows = summary.getByRole('list', { name: 'Страницы по книгам за период' }).getByRole('listitem')
  async function openTotals() {
    await page.getByRole('link', { name: 'Привычки', exact: true }).click()
    await expect(page.getByLabel('День по Москве:', { exact: true })).toHaveValue(day)
    await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
    await expect(summary.getByText('Всего: 20 стр.', { exact: true })).toBeVisible()
    await expect(summary.getByText('Книг с чтением: 2', { exact: true })).toBeVisible()
    await summary.getByRole('button', { name: 'Итоги по книгам', exact: true }).click()
  }
  await openTotals()
  await expect(count).toHaveText('Показано книг: 2 из 2.')
  await filter.selectOption(ids[0])
  await expect(count).toHaveText('Показано книг: 1 из 2.')
  await expect(rows).toHaveText([`${first}: 7 стр.`])

  await page.getByRole('link', { name: 'Книги', exact: true }).click()
  const card = catalogue.getByRole('listitem').filter({ has: page.getByText('Автор Север', { exact: true }) })
  await card.getByRole('button', { name: `Изменить карточку: ${title}`, exact: true }).click()
  await card.getByLabel('Автор книги', { exact: true }).fill('Автор Восток')
  const save = card.getByRole('button', { name: 'Сохранить карточку', exact: true })
  if (phone) await save.tap()
  else await save.press('Enter')
  await expect(catalogue.getByText('Карточка книги сохранена.', { exact: true })).toBeVisible()
  await expect(picker.getByRole('option', { name: corrected, exact: true })).toHaveAttribute('value', ids[0])

  await openTotals()
  await expect(filter).toHaveValue(ids[0])
  await expect(filter.locator('option:checked')).toHaveText(corrected)
  await expect(rows).toHaveText([`${corrected}: 7 стр.`])
  await expect(count).toHaveText('Показано книг: 1 из 2.')
  await filter.selectOption('')
  await expect(count).toHaveText('Показано книг: 2 из 2.')
  await expect(summary.getByText('Книг с чтением: 2', { exact: true })).toBeVisible()
  await expect(summary.getByText('Всего: 20 стр.', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await expect(rows).toHaveText([`${second}: 13 стр.`, `${corrected}: 7 стр.`])
  expect(await readDay()).toEqual(before)
  expect(writes).toEqual([`/api/books/${ids[0]}/metadata`])
})
