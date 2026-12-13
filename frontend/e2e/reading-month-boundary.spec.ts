import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test.use({ timezoneId: 'America/Los_Angeles' })

test('keeps both Moscow reading days separate when stepping across the month', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()

  const name = `Чтение на стыке месяцев ${randomUUID().slice(0, 8)}`
  const author = 'Автор тестовой книги'
  const label = `${name} · ${author}`
  await page.getByLabel('Название', { exact: true }).fill(name)
  await page.getByLabel('Автор', { exact: true }).fill(author)
  await page.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const day = journal.getByLabel('День чтения по Москве', { exact: true })
  const book = journal.getByLabel('Книга', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц')
  const save = journal.getByRole('button', { name: 'Записать страницы', exact: true })
  const previous = journal.getByRole('button', { name: 'Предыдущий день', exact: true })
  const next = journal.getByRole('button', { name: 'Следующий день', exact: true })
  const totals = journal.getByRole('list', { name: 'Страницы по книгам' })
  const [last, first] = info.project.name === 'phone'
    ? ['1996-07-31', '1996-08-01'] : ['1996-12-31', '1997-01-01']

  for (const [date, amount] of [[last, '7'], [first, '18']]) {
    await day.fill(date)
    await book.selectOption({ label })
    await pages.fill(amount)
    await save.click()
    await expect(totals.getByText(`${label}: ${amount} стр.`, { exact: true })).toBeVisible()
  }
  await pages.fill('3')
  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(pathname)
  })

  for (const [control, date, current, other] of [
    [previous, last, 7, 18],
    [next, first, 18, 7],
  ] as const) {
    const readDay = page.waitForRequest(request => {
      const url = new URL(request.url())
      return request.method() === 'GET' && url.pathname === '/api/reading' && url.searchParams.get('day') === date
    })
    if (info.project.name === 'phone') await control.tap()
    else await control.press('Enter')
    await readDay
    await expect(day).toHaveValue(date)
    await expect(totals.getByText(`${label}: ${current} стр.`, { exact: true })).toBeVisible()
    await expect(totals.getByText(`${label}: ${other} стр.`, { exact: true })).toHaveCount(0)
    await expect(book.locator('option:checked')).toHaveText(label)
    await expect(pages).toHaveValue('3')
  }
  expect(writes).toEqual([])
})
