import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('filters reading records by book rather than shared title', async ({ page }, info) => {
  const isPhone = info.project.name === 'phone'
  if (isPhone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  await expect(journal).toBeVisible()

  const title = `Один заголовок ${randomUUID().slice(0, 8)}`
  const authors = ['Автор Север', 'Автор Юг']
  const picker = journal.getByLabel('Книга', { exact: true })
  const createBook = page.getByRole('region', { name: 'Новая книга', exact: true })
  for (const author of authors) {
    await createBook.getByLabel('Название', { exact: true }).fill(title)
    await createBook.getByLabel('Автор', { exact: true }).fill(author)
    await createBook.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await expect(picker.getByRole('option', { name: `${title} · ${author}`, exact: true })).toHaveCount(1)
  }

  const day = isPhone ? '1978-04-04' : '1978-04-03'
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц')
  await date.fill(day)
  await expect(journal.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  const first = `${title} · ${authors[0]}`
  const second = `${title} · ${authors[1]}`
  for (const [label, amount, total] of [[first, '7', 7], [second, '13', 20]] as const) {
    await picker.selectOption({ label })
    await pages.fill(amount)
    await journal.getByRole('button', { name: 'Записать страницы', exact: true }).click()
    await expect(journal.getByText(`За день: ${total} стр.`, { exact: true })).toBeVisible()
  }
  await pages.fill('3')
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/reading') &&
        !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(request.method())
  })

  await journal.getByText('Отдельные записи (2)', { exact: true }).click()
  const filter = journal.getByLabel('Фильтр записей по книге', { exact: true })
  const rows = journal.getByRole('list', { name: 'Записи чтения', exact: true }).locator('li > span')
  const totals = journal.getByRole('list', { name: 'Страницы по книгам', exact: true })
  for (const [label, amount] of [[first, 7], [second, 13]] as const) {
    await filter.selectOption({ label })
    await expect(rows).toHaveText([`${label}: ${amount} стр.`])
    await expect(journal.getByText('Показано записей: 1 из 2.', { exact: true })).toBeVisible()
    await expect(journal.getByText('За день: 20 стр.', { exact: true })).toBeVisible()
    await expect(totals.getByText(`${first}: 7 стр.`, { exact: true })).toBeVisible()
    await expect(totals.getByText(`${second}: 13 стр.`, { exact: true })).toBeVisible()
    await expect(picker.locator('option:checked')).toHaveText(second)
    await expect(pages).toHaveValue('3')
    await expect(date).toHaveValue(day)
  }
  await journal.getByRole('button', { name: 'Сбросить фильтр записей', exact: true }).click()
  await expect(rows).toHaveCount(2)
  await expect(journal.getByText('Показано записей: 2 из 2.', { exact: true })).toBeVisible()
  expect(writes).toEqual([])
})
