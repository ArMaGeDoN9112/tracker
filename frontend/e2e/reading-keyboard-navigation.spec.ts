import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('Tab continues from reading and catalogue jump headings without changing the draft', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const title = `Атлас ${randomUUID().slice(0, 8)}`
  const author = 'Тестовый автор'
  const label = `${title} · ${author}`
  const year = (info.project.name === 'phone' ? 1964 : 1954) + info.repeatEachIndex
  const recordedDay = `${year}-06-04`
  const otherDay = `${year}-06-05`

  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const catalogue = page.getByRole('region', { name: 'Мои книги', exact: true })
  const form = page.getByRole('region', { name: 'Новая книга', exact: true })
  const journal = page.getByRole('region', { name: 'Записать чтение', exact: true })
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const picker = journal.getByLabel('Книга', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц', { exact: true })

  for (const bookTitle of [title, `Справочник ${title}`]) {
    await form.getByLabel('Название', { exact: true }).fill(bookTitle)
    await form.getByLabel('Автор', { exact: true }).fill(author)
    await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await expect(catalogue.getByText(bookTitle, { exact: true })).toBeVisible()
  }
  await date.fill(recordedDay)
  await picker.selectOption({ label })
  await pages.fill('13')
  await journal.getByRole('button', { name: 'Записать страницы', exact: true }).click()
  const total = journal.getByRole('list', { name: 'Страницы по книгам', exact: true })
  await expect(total.getByText(`${label}: 13 стр.`, { exact: true })).toBeVisible()

  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  await date.fill(otherDay)
  await pages.fill('7')
  await catalogue.getByRole('button', { name: `Открыть день чтения 04.06.${year}: ${label}`, exact: true }).press('Enter')
  await expect(journal.getByRole('heading', { name: 'Записать чтение', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(date).toBeFocused()
  await expect(date).toHaveValue(recordedDay)
  await expect(total.getByText(`${label}: 13 стр.`, { exact: true })).toBeVisible()

  await journal.getByRole('searchbox', { name: 'Поиск книги для записи по названию или автору' }).fill(`Нет совпадения: ${title}`)
  await journal.getByRole('button', { name: 'К каталогу книг', exact: true }).press('Enter')
  await expect(catalogue.getByRole('heading', { name: 'Мои книги', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(catalogue.getByRole('searchbox', { name: 'Поиск по названию или автору' })).toBeFocused()
  await expect(date).toHaveValue(recordedDay)
  await expect(picker.locator('option:checked')).toHaveText(label)
  await expect(pages).toHaveValue('7')
  expect(writes).toEqual([])
})
