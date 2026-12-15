import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('opens selected-day records from the exact book card without changing the add draft', async ({ page }, info) => {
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

  const day = isPhone ? '1979-08-13' : '1979-08-11'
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
    if (new URL(request.url()).pathname.startsWith('/api/') &&
        !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(request.method())
  })

  const catalog = page.getByRole('list', { name: 'Список книг', exact: true })
  const shortcut = (label: string) => catalog.getByRole('button', { name: `Записи за выбранный день: ${label}`, exact: true })
  const filter = journal.getByLabel('Фильтр записей по книге', { exact: true })
  const rows = journal.getByRole('list', { name: 'Записи чтения', exact: true }).locator('li > span')
  const totals = journal.getByRole('list', { name: 'Страницы по книгам', exact: true })
  const launch = async (label: string) => {
    if (isPhone) await shortcut(label).tap()
    else await shortcut(label).press('Enter')
  }
  for (const [label, amount] of [[first, 7], [second, 13]] as const) {
    await launch(label)
    const details = journal.locator('details[open] > summary')
    await expect(details).toHaveText(`Отдельные записи (1 из 2): ${label}`)
    await expect(details).toBeFocused()
    const bookValue = await picker.getByRole('option', { name: label, exact: true }).getAttribute('value')
    expect(bookValue).toBeTruthy()
    await expect(filter).toHaveValue(bookValue!)
    await expect(rows).toHaveText([`${label}: ${amount} стр.`])
    await expect(journal.getByText('За день: 20 стр.', { exact: true })).toBeVisible()
    await expect(totals.getByText(`${first}: 7 стр.`, { exact: true })).toBeVisible()
    await expect(totals.getByText(`${second}: 13 стр.`, { exact: true })).toBeVisible()
    await expect(picker.locator('option:checked')).toHaveText(second)
    await expect(pages).toHaveValue('3')
    await expect(date).toHaveValue(day)
  }

  await journal.getByRole('button', { name: `Исправить страницы: ${second} (13 стр.)`, exact: true }).click()
  const edit = journal.getByLabel('Исправленное число страниц', { exact: true })
  await edit.fill('16')
  await launch(first)
  await expect(page.getByText('Сначала завершите текущее действие в журнале чтения.', { exact: true })).toBeVisible()
  await expect(filter.locator('option:checked')).toHaveText(second)
  await expect(edit).toHaveValue('16')
  await journal.getByRole('button', { name: 'Отмена', exact: true }).click()
  await launch(first)
  await expect(rows).toHaveText([`${first}: 7 стр.`])
  await expect(page.getByText('Сначала завершите текущее действие в журнале чтения.', { exact: true })).toHaveCount(0)
  await journal.getByRole('button', { name: 'Сбросить фильтр записей', exact: true }).click()
  await expect(rows).toHaveCount(2)

  const empty = isPhone ? '1979-08-14' : '1979-08-12'
  await date.fill(empty)
  await expect(journal.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  await launch(first)
  await expect(journal.getByRole('heading', { name: 'Записать чтение', exact: true })).toBeFocused()
  await expect(date).toHaveValue(empty)
  await expect(pages).toHaveValue('3')
  expect(writes).toEqual([])
})
