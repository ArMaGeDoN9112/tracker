import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

async function openBooks(page: Page) {
  await page.goto('/?section=books')
  await signIn(page)
  await expect(page.getByRole('heading', { name: 'Записать чтение' })).toBeVisible()
}

async function signIn(page: Page) {
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
}

async function newBook(page: Page, title = `Книга ${randomUUID().slice(0, 8)}`) {
  await page.getByLabel('Название', { exact: true }).fill(title)
  await page.getByLabel('Автор', { exact: true }).fill('Тестовый автор')
  await page.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Мои книги' }).getByText(title, { exact: true })).toBeVisible()
  return `${title} · Тестовый автор`
}

const pages = (page: Page) => page.getByLabel('Прочитано страниц')
const bookPicker = (page: Page) => page.getByLabel('Книга', { exact: true })
const totals = (page: Page) => page.getByRole('list', { name: 'Страницы по книгам' })
const save = (page: Page) => page.getByRole('button', { name: 'Записать страницы', exact: true })

test('records whole pages across books, adds them up, and keeps Moscow days separate', async ({ page }) => {
  await openBooks(page)
  const first = await newBook(page)
  const second = await newBook(page)
  await bookPicker(page).selectOption({ label: first })
  await pages(page).fill('1.5')
  await save(page).click()
  await expect(page.getByText('Введите положительное целое число страниц', { exact: false })).toBeVisible()

  const initialTotal = await page.evaluate(async () => (await (await fetch('/api/reading')).json()).total_pages as number)
  for (const [label, amount, cumulative] of [[first, '12', 12], [first, '5', 17], [second, '7', 24]] as const) {
    await bookPicker(page).selectOption({ label })
    await pages(page).fill(amount)
    await save(page).click()
    await expect(page.getByText(`За день: ${initialTotal + cumulative} стр.`, { exact: true })).toBeVisible()
  }
  await expect(totals(page).getByText(`${first}: 17 стр.`, { exact: true })).toBeVisible()
  await expect(totals(page).getByText(`${second}: 7 стр.`, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Вчера', exact: true }).click()
  await expect(totals(page).getByText(first, { exact: false })).toHaveCount(0)
  await bookPicker(page).selectOption({ label: first })
  await pages(page).fill('3')
  await save(page).click()
  await expect(totals(page).getByText(`${first}: 3 стр.`, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Сегодня', exact: true }).click()
  await expect(totals(page).getByText(`${first}: 17 стр.`, { exact: true })).toBeVisible()
  await page.reload()
  await expect(totals(page).getByText(`${second}: 7 стр.`, { exact: true })).toBeVisible()
  await page.locator('.reading-totals summary').click()
  const records = page.getByRole('list', { name: 'Записи чтения' })
  await expect(records.getByText(`${first}: 12 стр.`, { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('rejects zero pages on the phone and saves exactly one page after correction', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'Checks the touch layout and numeric input hint')
  await page.setViewportSize({ width: 320, height: 720 })
  await openBooks(page)
  const book = await newBook(page)
  const selectedDay = '1972-06-11'
  const day = page.getByLabel('День чтения по Москве', { exact: true })
  const empty = page.getByText('За этот день записей чтения нет.', { exact: true })
  const input = pages(page)
  const submit = save(page)
  const writes: unknown[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/reading' && request.method() === 'POST') {
      writes.push(request.postDataJSON())
    }
  })

  await day.fill(selectedDay)
  await expect(empty).toBeVisible()
  await bookPicker(page).selectOption({ label: book })
  const bookId = await bookPicker(page).inputValue()
  await expect(input).toHaveAttribute('inputmode', 'numeric')
  await input.fill('0')
  await submit.tap()
  const error = page.getByRole('alert').filter({ hasText: 'Введите положительное целое число страниц' })
  await expect(error).toBeVisible()
  await expect(empty).toBeVisible()
  await expect(day).toHaveValue(selectedDay)
  await expect(bookPicker(page)).toHaveValue(bookId)
  expect(writes).toEqual([])

  await input.fill('1')
  await submit.tap()
  await expect(error).toHaveCount(0)
  await expect(day).toHaveValue(selectedDay)
  await expect(page.getByText('За день: 1 стр.', { exact: true })).toBeVisible()
  await expect(totals(page).getByText(`${book}: 1 стр.`, { exact: true })).toBeVisible()
  await page.getByText('Отдельные записи (1)', { exact: true }).tap()
  await expect(page.getByRole('list', { name: 'Записи чтения' }).getByRole('listitem')).toHaveCount(1)
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({ book_id: bookId, day: selectedDay, pages: 1 })
})

test('shows newest records first and keeps edited records in place', async ({ page }, testInfo) => {
  await openBooks(page)
  const book = await newBook(page)
  const [day, otherDay] = testInfo.project.name === 'phone'
    ? ['2000-09-04', '2000-09-03'] : ['2000-09-02', '2000-09-01']
  const date = page.getByLabel('День чтения по Москве', { exact: true })
  const selectDay = async (value: string) => {
    await date.fill(value)
    await expect(date).toHaveValue(value)
    await expect(save(page)).toBeEnabled()
  }
  const addPages = async (amount: number, cumulative: number) => {
    await bookPicker(page).selectOption({ label: book })
    await pages(page).fill(String(amount))
    await save(page).click()
    await expect(totals(page).getByText(`${book}: ${cumulative} стр.`, { exact: true })).toBeVisible()
  }
  const details = page.locator('.reading-totals details')
  const rows = page.getByRole('list', { name: 'Записи чтения' }).locator('li > span')
  const openDetails = async () => {
    if (await details.getAttribute('open') === null) await details.locator('summary').click()
  }

  await selectDay(otherDay)
  await addPages(9, 9)
  await selectDay(day)
  await addPages(3, 3)
  await addPages(5, 8)
  await addPages(7, 15)
  await openDetails()
  await expect(rows).toHaveText([7, 5, 3].map(n => `${book}: ${n} стр.`))

  await page.getByRole('button', { name: `Исправить страницы: ${book} (3 стр.)`, exact: true }).click()
  const correctedPages = page.getByLabel('Исправленное число страниц', { exact: true })
  const editForm = correctedPages.locator('xpath=ancestor::form')
  const dateLabel = (value: string) => `День записи по Москве: ${value.split('-').reverse().join('.')}.`
  await expect(editForm.getByText(dateLabel(day), { exact: true })).toBeVisible()
  await expect(editForm.locator('time')).toHaveAttribute('datetime', day)
  await expect(correctedPages).toHaveAccessibleDescription(dateLabel(day))
  await correctedPages.fill('4')
  await page.getByRole('button', { name: 'Сохранить исправление страниц' }).click()
  await expect(totals(page).getByText(`${book}: 16 стр.`, { exact: true })).toBeVisible()
  await openDetails()
  await expect(rows).toHaveText([7, 5, 4].map(n => `${book}: ${n} стр.`))

  await page.getByRole('button', { name: `Удалить запись чтения: ${book} (5 стр.)`, exact: true }).click()
  await page.getByRole('button', { name: 'Да, удалить запись чтения', exact: true }).click()
  await expect(totals(page).getByText(`${book}: 11 стр.`, { exact: true })).toBeVisible()
  await expect(date).toHaveValue(day)
  await openDetails()
  await expect(rows).toHaveText([7, 4].map(n => `${book}: ${n} стр.`))
  await selectDay(otherDay)
  await expect(totals(page).getByText(`${book}: 9 стр.`, { exact: true })).toBeVisible()
  await openDetails()
  await expect(rows).toHaveText([`${book}: 9 стр.`])
  await page.getByRole('button', { name: `Исправить страницы: ${book} (9 стр.)`, exact: true }).click()
  await expect(editForm.locator('time')).toHaveAttribute('datetime', otherDay)
  await expect(correctedPages).toHaveAccessibleDescription(dateLabel(otherDay))
  await selectDay(day)
  await expect(correctedPages).toHaveCount(0)
  await expect(totals(page).getByText(`${book}: 11 стр.`, { exact: true })).toBeVisible()
})

test('filters only reading day details and keeps the entry draft and totals', async ({ page }, testInfo) => {
  await openBooks(page)
  const first = await newBook(page)
  const second = await newBook(page)
  const day = testInfo.project.name === 'phone' ? '2000-09-11' : '2000-09-08'
  const date = page.getByLabel('День чтения по Москве', { exact: true })
  await date.fill(day)
  await expect(page.getByText('За этот день записей чтения нет.')).toBeVisible()
  for (const [book, amount] of [[first, '3'], [second, '5']]) {
    await bookPicker(page).selectOption({ label: book })
    await pages(page).fill(amount)
    await save(page).click()
    await expect(totals(page).getByText(`${book}: ${amount} стр.`, { exact: true })).toBeVisible()
  }

  let writes = 0
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/reading') && request.method() !== 'GET') writes++
  })
  const details = page.locator('.reading-totals details')
  const rows = page.getByRole('list', { name: 'Записи чтения' }).locator('li > span')
  const filter = page.getByLabel('Фильтр записей по книге', { exact: true })
  await details.locator('summary').click()
  await expect(rows).toHaveText([`${second}: 5 стр.`, `${first}: 3 стр.`])
  await pages(page).fill('9')
  await filter.selectOption({ label: first })
  await expect(rows).toHaveText([`${first}: 3 стр.`])
  await expect(page.getByText('За день: 8 стр.', { exact: true })).toBeVisible()
  await expect(totals(page).getByRole('listitem')).toHaveCount(2)
  await expect(bookPicker(page).locator('option:checked')).toHaveText(second)
  await expect(pages(page)).toHaveValue('9')
  expect(writes).toBe(0)

  await page.getByRole('button', { name: `Исправить страницы: ${first} (3 стр.)`, exact: true }).click()
  await expect(filter).toBeDisabled()
  await page.getByLabel('Исправленное число страниц').fill('4')
  await page.getByRole('button', { name: 'Сохранить исправление страниц' }).click()
  await expect(page.getByText('За день: 9 стр.', { exact: true })).toBeVisible()
  if (await details.getAttribute('open') === null) await details.locator('summary').click()
  await expect(filter.locator('option:checked')).toHaveText(first)
  await expect(rows).toHaveText([`${first}: 4 стр.`])
  await filter.selectOption('')
  await expect(rows).toHaveText([`${second}: 5 стр.`, `${first}: 4 стр.`])
  await expect(bookPicker(page).locator('option:checked')).toHaveText(second)
  await expect(pages(page)).toHaveValue('9')
  await expect(date).toHaveValue(day)
  expect(writes).toBe(1)
})

test('jumps from the daily total to existing reading entries without losing the filter or draft', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await openBooks(page)
  const first = await newBook(page)
  const second = await newBook(page)
  const day = info.project.name === 'phone' ? '1991-04-15' : '1991-04-14'
  const date = page.getByLabel('День чтения по Москве', { exact: true })
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const jump = journal.getByRole('button', { name: 'К отдельным записям', exact: true })
  await date.fill(day)
  await expect(journal.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  await expect(jump).toHaveCount(0)
  for (const [label, amount, total] of [[first, '5', 5], [second, '7', 12]] as const) {
    await bookPicker(page).selectOption({ label })
    await pages(page).fill(amount)
    await save(page).click()
    await expect(journal.getByText(`За день: ${total} стр.`, { exact: true })).toBeVisible()
  }
  const details = journal.locator('.reading-totals details')
  const summary = details.locator(':scope > summary')
  const filter = details.getByLabel('Фильтр записей по книге', { exact: true })
  const readsAndWrites: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/reading')) readsAndWrites.push(request.method())
  })
  const openEntries = async () => {
    if (info.project.name === 'phone') await jump.tap()
    else await jump.press('Enter')
    await expect(summary).toBeFocused()
    await expect(details).toHaveAttribute('open', '')
  }
  await expect(details).not.toHaveAttribute('open', '')
  await pages(page).fill('18')
  await openEntries()
  await filter.selectOption({ label: first })
  await summary.press('Space')
  await expect(details).not.toHaveAttribute('open', '')
  await openEntries()
  await expect(filter.locator('option:checked')).toHaveText(first)
  await expect(details.getByText('Показано записей: 1 из 2.', { exact: true })).toBeVisible()
  await expect(bookPicker(page).locator('option:checked')).toHaveText(second)
  await expect(pages(page)).toHaveValue('18')
  await expect(date).toHaveValue(day)
  await expect(journal.getByText('За день: 12 стр.', { exact: true })).toBeVisible()
  expect(readsAndWrites).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('counts visible reading records, including after deleting the last matching record', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await openBooks(page)
  const first = await newBook(page)
  const second = await newBook(page)
  const day = testInfo.project.name === 'phone' ? '2000-09-19' : '2000-09-18'
  const date = page.getByLabel('День чтения по Москве', { exact: true })
  await date.fill(day)
  await expect(page.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  for (const [book, amount, cumulative] of [[first, '3', 3], [first, '4', 7], [second, '5', 12]] as const) {
    await bookPicker(page).selectOption({ label: book })
    await pages(page).fill(amount)
    await save(page).click()
    await expect(page.getByText(`За день: ${cumulative} стр.`, { exact: true })).toBeVisible()
  }

  const details = page.locator('.reading-totals details')
  const summary = details.locator(':scope > summary')
  const rows = page.getByRole('list', { name: 'Записи чтения' }).locator('li > span')
  const filter = page.getByLabel('Фильтр записей по книге', { exact: true })
  const reset = details.getByRole('button', { name: 'Сбросить фильтр записей', exact: true })
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/reading') && !['GET', 'HEAD'].includes(request.method())) writes.push(request.method())
  })
  const count = (visible: number, total: number) => details.getByText(`Показано записей: ${visible} из ${total}.`, { exact: true })
  const openDetails = async () => {
    if (await details.getAttribute('open') === null) await details.locator('summary').click()
  }

  await openDetails()
  await expect(count(3, 3)).toBeVisible()
  await expect(summary).toHaveText('Отдельные записи (3)')
  await expect(reset).toHaveCount(0)
  await pages(page).fill('9')
  await filter.selectOption({ label: first })
  await expect(count(2, 3)).toBeVisible()
  await summary.press('Space')
  await expect(details).not.toHaveAttribute('open', '')
  await expect(summary).toHaveText(`Отдельные записи (2 из 3): ${first}`)
  await expect(summary).toHaveAccessibleName(`Отдельные записи (2 из 3): ${first}`)
  await expect(summary).toBeFocused()
  await summary.press('Enter')
  await expect(details).toHaveAttribute('open', '')
  await expect(filter.locator('option:checked')).toHaveText(first)
  await expect(date).toHaveValue(day)
  await expect(rows).toHaveText([`${first}: 4 стр.`, `${first}: 3 стр.`])
  await expect(page.getByText('За день: 12 стр.', { exact: true })).toBeVisible()
  await expect(totals(page).getByText(`${first}: 7 стр.`, { exact: true })).toBeVisible()
  await expect(totals(page).getByText(`${second}: 5 стр.`, { exact: true })).toBeVisible()
  await filter.selectOption({ label: second })
  await expect(summary).toHaveText(`Отдельные записи (1 из 3): ${second}`)
  await expect(page.getByText('За день: 12 стр.', { exact: true })).toBeVisible()
  await reset.press('Enter')
  await expect(count(3, 3)).toBeVisible()
  await expect(summary).toHaveText('Отдельные записи (3)')
  await expect(filter).toBeFocused()
  await expect(filter).toHaveValue('')
  await expect(reset).toHaveCount(0)
  await expect(pages(page)).toHaveValue('9')
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([])
  await filter.selectOption({ label: first })


  for (const [amount, remainder, visible, total] of [[4, 8, 1, 2], [3, 5, 0, 1]] as const) {
    await page.getByRole('button', { name: `Удалить запись чтения: ${first} (${amount} стр.)`, exact: true }).click()
    await page.getByRole('button', { name: 'Да, удалить запись чтения', exact: true }).click()
    await expect(page.getByText(`За день: ${remainder} стр.`, { exact: true })).toBeVisible()
    await openDetails()
    await expect(filter.locator('option:checked')).toHaveText(first)
    await expect(count(visible, total)).toBeVisible()
  }

  await expect(rows).toHaveCount(0)
  await expect(summary).toHaveText(`Отдельные записи (0 из 1): ${first}`)
  await expect(details.getByText('За этот день нет записей по выбранной книге.', { exact: true })).toBeVisible()
  if (testInfo.project.name === 'phone') await reset.tap()
  else await reset.press('Enter')
  await expect(details.locator('summary')).toBeFocused()
  await expect(details).toHaveAttribute('open', '')
  await expect(filter).toHaveCount(0)
  await expect(reset).toHaveCount(0)
  await expect(count(1, 1)).toBeVisible()
  await expect(summary).toHaveText('Отдельные записи (1)')
  await expect(rows).toHaveText([`${second}: 5 стр.`])
  await expect(totals(page).getByRole('listitem')).toHaveText([`${second}: 5 стр.`])
  await expect(bookPicker(page).locator('option:checked')).toHaveText(second)
  await expect(pages(page)).toHaveValue('9')
  await expect(date).toHaveValue(day)
  expect(writes).toEqual(['POST', 'POST'])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('retries the same reading entry after a lost response and keeps its date fixed', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await openBooks(page)
  const book = await newBook(page)
  const other = await newBook(page)
  await bookPicker(page).selectOption({ label: book })
  const writes: string[] = []
  await page.route('**/api/reading', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    writes.push(route.request().postData() ?? '')
    if (writes.length === 1) {
      expect((await route.fetch()).status()).toBe(200)
      return route.abort('failed')
    }
    return route.continue()
  })
  const journal = page.getByRole('region', { name: 'Записать чтение', exact: true })
  const day = journal.getByLabel('День чтения по Москве', { exact: true })
  const originalDay = await day.inputValue()
  expect(originalDay).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  const retry = journal.getByRole('button', { name: 'Повторить запись страниц', exact: true })
  const dateLabel = 'День записи по Москве: ' + originalDay.split('-').reverse().join('.')
  const writeError = journal.getByText(/Не удалось подтвердить запись страниц/)
  async function checkRetryDate() {
    await expect(writeError).toContainText(dateLabel)
    await expect(writeError.locator('time')).toHaveAttribute('datetime', originalDay)
    await expect(retry).toHaveAccessibleDescription(new RegExp(dateLabel.replaceAll('.', '[.]')))
    await expect(day).toHaveValue(originalDay)
  }

  await pages(page).fill('9')
  await save(page).click()
  await checkRetryDate()
  await expect(page.getByLabel('День чтения по Москве', { exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Предыдущий день', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Следующий день', exact: true })).toBeDisabled()
  await expect(pages(page)).toBeDisabled()
  const chooseOther = page.getByRole('button', { name: `К записи чтения: ${other}`, exact: true })
  await chooseOther.click()
  const lockedHint = page.getByText('Сначала завершите текущую запись в журнале чтения.', { exact: true })
  await expect(lockedHint).toBeVisible()
  await expect(bookPicker(page).locator('option:checked')).toHaveText(book)
  expect(writes).toHaveLength(1)
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  await page.getByLabel('День по Москве:', { exact: true }).fill('2000-01-05')
  await page.getByRole('link', { name: 'Открыть книги', exact: true }).click()
  await checkRetryDate()
  await retry.press('Enter')
  await expect(writeError).toHaveCount(0)
  await expect(retry).toHaveCount(0)
  await expect(page.getByLabel('День чтения по Москве', { exact: true })).toHaveValue('2000-01-05')
  await expect(page.getByText('За этот день записей чтения нет.')).toBeVisible()
  await page.getByRole('button', { name: 'Сегодня', exact: true }).click()
  await expect(totals(page).getByText(`${book}: 9 стр.`, { exact: true })).toBeVisible()
  await expect(lockedHint).toHaveCount(0)
  expect(writes).toEqual([writes[0], writes[0]])
  expect(JSON.parse(writes[0])).toMatchObject({ day: originalDay, pages: 9 })
  await journal.getByText(/^Отдельные записи \(/).click()
  const dayRows = journal.getByRole('list', { name: 'Записи чтения', exact: true }).getByRole('listitem')
  await expect(dayRows.filter({ hasText: `${book}: 9 стр.` })).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await expect(page.getByLabel('День чтения по Москве', { exact: true })).toBeEnabled()
})

test('corrects a stored entry, retries its exact revision, and does not add another row', async ({ page }) => {
  await openBooks(page)
  const book = await newBook(page)
  await bookPicker(page).selectOption({ label: book })
  await pages(page).fill('11')
  await save(page).click()
  await expect(totals(page).getByText(`${book}: 11 стр.`, { exact: true })).toBeVisible()

  const writes: string[] = []
  await page.route(/\/api\/reading\/[a-f0-9-]+$/, async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    writes.push(route.request().postData() ?? '')
    if (writes.length === 1) {
      expect((await route.fetch()).status()).toBe(200)
      return route.abort('failed')
    }
    return route.continue()
  })
  await page.locator('.reading-totals summary').click()
  await page.getByRole('button', { name: `Исправить страницы: ${book} (11 стр.)`, exact: true }).click()
  await page.getByLabel('Исправленное число страниц').fill('6')
  await page.getByRole('button', { name: 'Сохранить исправление страниц' }).click()
  await expect(page.getByText('Не удалось подтвердить запись страниц.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Повторить исправление страниц' }).click()
  await expect(totals(page).getByText(`${book}: 6 стр.`, { exact: true })).toBeVisible()
  await page.locator('.reading-totals summary').click()
  await expect(page.getByRole('list', { name: 'Записи чтения' }).getByRole('listitem').filter({ hasText: book })).toHaveCount(1)
  await expect(page.getByRole('list', { name: 'Записи чтения' }).getByRole('button', {
    name: `Исправить страницы: ${book} (6 стр.)`, exact: true,
  })).toHaveCount(1)
  expect(writes).toEqual([writes[0], writes[0]])
})

test('confirms removal of the last entry and retries safely if the response is lost', async ({ page }, testInfo) => {
  await openBooks(page)
  const book = await newBook(page)
  const date = testInfo.project.name === 'phone' ? '2000-01-03' : '2000-01-02'
  await page.getByLabel('День чтения по Москве', { exact: true }).fill(date)
  await expect(page.getByText('За этот день записей чтения нет.')).toBeVisible()
  await bookPicker(page).selectOption({ label: book })
  await pages(page).fill('18')
  await save(page).click()
  await expect(totals(page).getByText(`${book}: 18 стр.`, { exact: true })).toBeVisible()

  const writes: string[] = []
  await page.route(/\/api\/reading\/[a-f0-9-]+\/delete$/, async route => {
    writes.push(route.request().postData() ?? '')
    if (writes.length === 1) {
      expect((await route.fetch()).status()).toBe(200)
      return route.abort('failed')
    }
    return route.continue()
  })
  await page.locator('.reading-totals summary').click()
  const remove = page.getByRole('button', { name: `Удалить запись чтения: ${book} (18 стр.)`, exact: true })
  await remove.click()
  await page.getByRole('button', { name: 'Отмена', exact: true }).click()
  expect(writes).toHaveLength(0)
  await remove.click()
  await page.getByRole('button', { name: 'Да, удалить запись чтения', exact: true }).click()
  await page.getByRole('button', { name: 'Повторить удаление записи' }).click()
  await expect(page.getByText('За этот день записей чтения нет.')).toBeVisible()
  await expect(totals(page)).toHaveCount(0)
  expect(writes).toEqual([writes[0], writes[0]])
})

test('shows reading on the habits day without editing a similarly named habit', async ({ page }, testInfo) => {
  await openBooks(page)
  const book = await newBook(page)
  const date = testInfo.project.name === 'phone' ? '2000-02-03' : '2000-02-02'
  await page.getByLabel('День чтения по Москве', { exact: true }).fill(date)
  await bookPicker(page).selectOption({ label: book })
  await pages(page).fill('18')
  await save(page).click()
  await expect(totals(page).getByText(`${book}: 18 стр.`, { exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const card = page.getByRole('region', { name: 'Чтение', exact: true })
  await expect(card).toBeVisible()
  const habitDate = page.getByLabel('День по Москве:', { exact: true })
  await expect(habitDate).toHaveValue(date)
  await expect(card.getByRole('status')).toHaveText('Выполнено · 18 стр.')
  const habit = `Чтение ${randomUUID().slice(0, 8)}`
  await page.getByLabel('Название', { exact: true }).fill(habit)
  await page.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
  const custom = page.getByRole('listitem').filter({ hasText: habit })
  await expect(custom).toBeVisible()
  await expect(card.getByRole('status')).not.toHaveText('Загружаем итог чтения…')
  await expect(custom.getByText('В этот день привычки ещё не было.')).toBeVisible()

  const navigationWrites: string[] = []
  page.on('request', request => {
    if (/\/api\/(reading|habits)(?:[/?]|$)/.test(request.url()) && request.method() !== 'GET') {
      navigationWrites.push(request.url())
    }
  })
  await habitDate.fill('2000-02-01')
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  await card.getByRole('link', { name: 'Открыть книги', exact: true }).click()
  const readDate = page.getByLabel('День чтения по Москве', { exact: true })
  await expect(readDate).toHaveValue('2000-02-01')
  await expect(page.getByText('За этот день записей чтения нет.')).toBeVisible()
  await page.getByRole('button', { name: 'Сегодня', exact: true }).click()
  const today = await readDate.getAttribute('max')
  await expect(readDate).toHaveValue(today!)
  await page.getByRole('link', { name: 'Мои привычки', exact: true }).click()
  await expect(habitDate).toHaveValue(today!)
  expect(navigationWrites).toEqual([])
})

test('shows an explicit reading skip distinctly from a day without a record', async ({ page }, testInfo) => {
  await openBooks(page)
  const day = testInfo.project.name === 'phone' ? '2000-03-03' : '2000-03-02'
  await page.evaluate(async day => {
    const { csrf_token } = await (await fetch('/api/auth/csrf')).json()
    const result = await fetch('/api/reading/skip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf_token },
      body: JSON.stringify({ operation_id: crypto.randomUUID(), day, skipped: true, expected_revision: 0 }),
    })
    if (!result.ok) throw new Error('Could not mark synthetic skip')
  }, day)
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const dayPicker = page.getByLabel('День по Москве:', { exact: true })
  const card = page.getByRole('region', { name: 'Чтение', exact: true })
  await dayPicker.fill(day)
  await expect(card.getByRole('status')).toHaveText('Не выполнено')
  await dayPicker.fill('2000-03-01')
  await expect(card.getByRole('status')).toHaveText('Нет записи')
})

test('marks and clears a reading skip without losing its day on retry', async ({ page }, testInfo) => {
  await openBooks(page)
  const book = await newBook(page)
  const day = testInfo.project.name === 'phone' ? '2000-04-03' : '2000-04-02'
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const dayPicker = page.getByLabel('День по Москве:', { exact: true })
  const card = page.getByRole('region', { name: 'Чтение', exact: true })
  await dayPicker.fill(day)
  await expect(card.getByRole('status')).toHaveText('Нет записи')

  const writes: string[] = []
  await page.route('**/api/reading/skip', async route => {
    writes.push(route.request().postData() ?? '')
    if (writes.length === 1) {
      expect((await route.fetch()).status()).toBe(200)
      return route.abort('failed')
    }
    return route.continue()
  })
  const skip = card.getByRole('button', { name: 'Не читал', exact: true })
  const clear = card.getByRole('button', { name: 'Снять отметку чтения', exact: true })
  await skip.click()
  await expect(card.getByRole('alert')).toContainText('Не удалось подтвердить отметку')
  await expect(dayPicker).toBeDisabled()
  await card.getByRole('button', { name: 'Повторить отметку чтения' }).click()
  await expect(card.getByRole('status')).toHaveText('Не выполнено')
  expect(writes).toEqual([writes[0], writes[0]])
  await expect(dayPicker).toBeEnabled()
  await clear.click()
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  await skip.click()
  await expect(card.getByRole('status')).toHaveText('Не выполнено')

  await card.getByRole('link', { name: 'Открыть книги' }).click()
  await page.getByLabel('День чтения по Москве', { exact: true }).fill(day)
  await bookPicker(page).selectOption({ label: book })
  await pages(page).fill('6')
  await save(page).click()
  await expect(totals(page).getByText(`${book}: 6 стр.`, { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  await dayPicker.fill(day)
  await expect(card.getByRole('status')).toHaveText('Выполнено · 6 стр.')
  await expect(skip.or(clear)).toHaveCount(0)
})

test('reloads a newer reading mark instead of silently overwriting it', async ({ page }, testInfo) => {
  await openBooks(page)
  const day = testInfo.project.name === 'phone' ? '2000-05-03' : '2000-05-02'
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const dayPicker = page.getByLabel('День по Москве:', { exact: true })
  const card = page.getByRole('region', { name: 'Чтение', exact: true })
  await dayPicker.fill(day)
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  await page.evaluate(async day => {
    const { csrf_token } = await (await fetch('/api/auth/csrf')).json()
    const result = await fetch('/api/reading/skip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf_token },
      body: JSON.stringify({ operation_id: crypto.randomUUID(), day, skipped: true, expected_revision: 0 }),
    })
    if (!result.ok) throw new Error('Could not simulate another tab marking this day')
  }, day)
  await card.getByRole('button', { name: 'Не читал', exact: true }).click()
  await expect(card.getByRole('alert')).toContainText('Итог чтения изменился')
  await expect(card.getByRole('status')).toHaveText('Не выполнено')
  await expect(dayPicker).toBeEnabled()
})

test('shows reading for 7 and 30 days and refreshes the summary after changes', async ({ page }, testInfo) => {
  await openBooks(page)
  const book = await newBook(page)
  const month = testInfo.project.name === 'phone' ? '09' : '06'
  const readingDay = `2001-${month}-03`
  const end = `2001-${month}-15`
  await page.getByLabel('День чтения по Москве', { exact: true }).fill(readingDay)
  await bookPicker(page).selectOption({ label: book })
  await pages(page).fill('16')
  await save(page).click()
  await expect(totals(page).getByText(`${book}: 16 стр.`, { exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const dayPicker = page.getByLabel('День по Москве:', { exact: true })
  const card = page.getByRole('region', { name: 'Чтение', exact: true })
  const summary = card.getByRole('region', { name: 'Сводка чтения', exact: true })
  await dayPicker.fill(end)
  await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
  await expect(summary.getByRole('status')).toHaveText('Всего: 0 стр.')
  await expect(summary.getByText('Дни без записи: 7')).toBeVisible()
  await card.getByRole('button', { name: 'Не читал', exact: true }).click()
  await expect(summary.getByText('Пропуски: 1')).toBeVisible()
  await expect(summary.getByText('Дни без записи: 6')).toBeVisible()
  await card.getByRole('button', { name: 'Снять отметку чтения', exact: true }).click()
  await expect(summary.getByText('Пропуски: 0')).toBeVisible()

  await summary.getByRole('button', { name: '30 дней', exact: true }).click()
  await expect(summary.getByRole('status')).toHaveText('Всего: 16 стр.')
  await expect(summary.getByText('Дни с чтением: 1')).toBeVisible()
  await summary.getByText('Чтение по дням', { exact: true }).click()
  const rows = summary.getByRole('list', { name: 'Дни чтения' }).getByRole('listitem')
  await expect(rows).toHaveCount(30)
  await expect(rows.filter({ hasText: '16 стр.' })).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await dayPicker.fill(`2001-${month}-02`)
  await expect(summary.getByRole('status')).toHaveText('Всего: 0 стр.')
  await expect(summary.locator(`time[datetime="2001-${month}-02"]`).first()).toBeVisible()
})

test('retries a failed reading summary without losing its selected day or period', async ({ page }, testInfo) => {
  await openBooks(page)
  const book = await newBook(page)
  const month = testInfo.project.name === 'phone' ? '10' : '05'
  const day = `1998-${month}-21`
  await page.getByLabel('День чтения по Москве', { exact: true }).fill(day)
  await bookPicker(page).selectOption({ label: book })
  await pages(page).fill('18')
  await save(page).click()
  await expect(totals(page).getByText(`${book}: 18 стр.`, { exact: true })).toBeVisible()

  const requests: { days: string | null; end: string | null }[] = []
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') {
      writes.push(request.method())
    }
  })
  await page.route(/\/api\/reading\/summary\?/, async route => {
    const { searchParams } = new URL(route.request().url())
    const query = { days: searchParams.get('days'), end: searchParams.get('end') }
    requests.push(query)
    if (query.days === '30' && requests.filter(request => request.days === '30').length === 1) {
      await route.fulfill({ status: 503, json: { detail: 'Temporary test outage' } })
    } else {
      await route.continue()
    }
  })

  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const dayPicker = page.getByLabel('День по Москве:', { exact: true })
  const card = page.getByRole('region', { name: 'Чтение', exact: true })
  const summary = card.getByRole('region', { name: 'Сводка чтения', exact: true })
  const dailyTotal = card.getByText('Выполнено · 18 стр.', { exact: true })
  await expect(dayPicker).toHaveValue(day)
  await expect(dailyTotal).toBeVisible()
  await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
  await expect(summary.getByRole('status')).toHaveText('Всего: 18 стр.')

  const dayDetails = summary.getByText('Чтение по дням', { exact: true })
  const dayList = summary.getByRole('list', { name: 'Дни чтения', exact: true })
  const rows = dayList.getByRole('listitem')
  await dayDetails.press('Enter')
  await expect(dayList).toBeVisible()
  await expect(rows).toHaveCount(7)

  const monthButton = summary.getByRole('button', { name: '30 дней', exact: true })
  await monthButton.click()
  await expect(summary.getByRole('alert')).toHaveText('Не удалось загрузить сводку чтения.')
  await expect(summary.getByText(/^Всего:/)).toHaveCount(0)
  await expect(dayDetails).toHaveCount(0)
  await expect(dayList).toHaveCount(0)
  await expect(dailyTotal).toBeVisible()
  await expect(dayPicker).toHaveValue(day)
  await expect(monthButton).toHaveAttribute('aria-pressed', 'true')
  expect(requests).toEqual([{ days: '7', end: day }, { days: '30', end: day }])

  await summary.getByRole('button', { name: 'Повторить загрузку сводки чтения', exact: true }).click()
  await expect(summary.getByRole('status')).toHaveText('Всего: 18 стр.')
  await expect(summary.getByRole('alert')).toHaveCount(0)
  await expect(monthButton).toHaveAttribute('aria-pressed', 'true')
  await expect(dayPicker).toHaveValue(day)
  await expect(dailyTotal).toBeVisible()
  await expect(dayList).toBeVisible()
  await expect(rows).toHaveCount(30)
  await expect(rows.filter({ has: page.locator(`time[datetime="${day}"]`) })).toContainText('18 стр.')
  expect(requests).toEqual([{ days: '7', end: day }, { days: '30', end: day }, { days: '30', end: day }])
  await dayDetails.click()
  await expect(dayList).toBeHidden()
  const weekButton = summary.getByRole('button', { name: '7 дней', exact: true })
  await weekButton.click()
  await expect(dayDetails).toBeVisible()
  await expect(dayList).toBeHidden()
  await dayDetails.click()
  await expect(rows).toHaveCount(7)
  expect(requests.map(request => request.days)).toEqual(['7', '30', '30', '7'])
  expect(writes).toEqual([])
})

test('steps between adjacent journal days without writes or future dates', async ({ page }, testInfo) => {
  await openBooks(page)
  const book = await newBook(page)
  const picker = page.getByLabel('День чтения по Москве', { exact: true })
  const previous = page.getByRole('button', { name: 'Предыдущий день', exact: true })
  const next = page.getByRole('button', { name: 'Следующий день', exact: true })
  const serverToday = await picker.getAttribute('max')
  expect(serverToday).toBeTruthy()
  await expect(picker).toHaveValue(serverToday!)
  await expect(next).toBeDisabled()
  const monthEnd = testInfo.project.name === 'phone' ? '2008-04-30' : '2008-02-29'
  const monthStart = testInfo.project.name === 'phone' ? '2008-05-01' : '2008-03-01'
  await picker.fill(monthEnd)
  await bookPicker(page).selectOption({ label: book })
  await pages(page).fill('12')
  await save(page).click()
  await expect(totals(page).getByText(`${book}: 12 стр.`, { exact: true })).toBeVisible()

  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(request.method())
  })
  await next.click()
  await expect(picker).toHaveValue(monthStart)
  await expect(page.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  if (testInfo.project.name === 'phone') await previous.tap()
  else await previous.press('Enter')
  await expect(picker).toHaveValue(monthEnd)
  await expect(totals(page).getByText(`${book}: 12 стр.`, { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Вчера', exact: true }).click()
  await expect(next).toBeEnabled()
  await next.click()
  await expect(picker).toHaveValue(serverToday!)
  await expect(next).toBeDisabled()
  await expect(previous).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(writes).toEqual([])
})

test('opens a Moscow day from the reading summary without writing', async ({ page }, testInfo) => {
  await openBooks(page)
  const book = await newBook(page)
  const month = testInfo.project.name === 'phone' ? '08' : '04'
  const readingDay = `2002-${month}-03`
  const end = `2002-${month}-06`
  await page.getByLabel('День чтения по Москве', { exact: true }).fill(readingDay)
  await bookPicker(page).selectOption({ label: book })
  await pages(page).fill('16')
  await save(page).click()
  await expect(totals(page).getByText(`${book}: 16 стр.`, { exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const dayPicker = page.getByLabel('День по Москве:', { exact: true })
  const card = page.getByRole('region', { name: 'Чтение', exact: true })
  const summaryToggle = card.getByRole('button', { name: 'Сводка чтения', exact: true })
  await dayPicker.fill(end)
  await summaryToggle.click()
  await card.getByText('Чтение по дням', { exact: true }).click()
  const dateButton = card.getByRole('button', { name: `Открыть день чтения 03.${month}.2002` })

  // An unconfirmed write stays on its original day and doesn't allow a date jump.
  await page.route('**/api/reading/skip', async route => {
    if (route.request().method() === 'POST') await route.abort('failed')
    else await route.continue()
  }, { times: 1 })
  await card.getByRole('button', { name: 'Не читал', exact: true }).click()
  await expect(card.getByRole('alert')).toContainText('Не удалось подтвердить')
  await expect(dateButton).toBeDisabled()
  await expect(dayPicker).toHaveValue(end)
  await card.getByRole('button', { name: 'Повторить отметку чтения' }).click()
  await expect(card.getByText('Пропуски: 1', { exact: true })).toBeVisible()
  await expect(dateButton).toBeVisible()
  await expect(dateButton).toBeEnabled()

  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') {
      writes.push(request.method() + ' ' + new URL(request.url()).pathname)
    }
  })
  if (testInfo.project.name === 'phone') await dateButton.tap()
  else { await dateButton.focus(); await dateButton.press('Enter') }
  await expect(dayPicker).toHaveValue(readingDay)
  await expect(summaryToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(card.getByRole('heading', { name: 'Чтение' })).toBeFocused()
  await expect(card.getByRole('status')).toHaveText('Выполнено · 16 стр.')
  await card.getByRole('link', { name: 'Открыть книги', exact: true }).click()
  await expect(page.getByLabel('День чтения по Москве', { exact: true })).toHaveValue(readingDay)
  await expect(totals(page).getByText(`${book}: 16 стр.`, { exact: true })).toBeVisible()
  expect(writes).toEqual([])
})

test('changes a book status with safe retry and retains its recorded pages', async ({ page }) => {
  await openBooks(page)
  const book = await newBook(page)
  const name = book.split(' · ')[0]
  await bookPicker(page).selectOption({ label: book })
  await pages(page).fill('8')
  await save(page).click()
  await expect(totals(page).getByText(`${book}: 8 стр.`, { exact: true })).toBeVisible()

  const list = page.getByRole('region', { name: 'Мои книги' })
  const card = list.getByRole('listitem').filter({ hasText: name })
  const payloads: string[] = []
  await page.route(/\/api\/books\/[\da-f-]+\/status$/, async route => {
    payloads.push(route.request().postData() ?? '')
    if (payloads.length !== 1) return route.continue()
    expect((await route.fetch()).status()).toBe(200)
    return route.abort('failed')
  })
  await card.getByRole('button', { name: `Изменить статус: ${name}` }).click()
  await card.getByLabel('Новый статус').selectOption({ label: 'Прочитана' })
  await card.getByRole('button', { name: 'Сохранить статус' }).click()
  await expect(list.getByRole('alert')).toContainText('Не удалось подтвердить смену статуса книги')
  await expect(card.getByLabel('Новый статус')).toBeDisabled()
  await card.getByRole('button', { name: 'Повторить смену статуса' }).click()
  await expect(card.getByText('Прочитана', { exact: true })).toBeVisible()
  expect(payloads).toEqual([payloads[0], payloads[0]])
  await page.reload()
  await expect(card.getByText('Прочитана', { exact: true })).toBeVisible()
  await expect(totals(page).getByText(`${book}: 8 стр.`, { exact: true })).toBeVisible()
})

test('an older API without the stats endpoint still saves reading and shows book cards', async ({ page }, testInfo) => {
  let statsReads = 0
  let readingWrites = 0
  await page.route('**/api/reading/book-stats', route => {
    statsReads++
    return route.fulfill({ status: 404, json: { detail: 'Not Found' } })
  })
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/reading' && request.method() !== 'GET') readingWrites++
  })
  await openBooks(page)
  const title = `Старый каталог ${randomUUID().slice(0, 8)}`
  const book = await newBook(page, title)
  const catalog = page.getByRole('region', { name: 'Мои книги' })
  const card = catalog.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) })
  const alert = catalog.getByRole('alert').filter({ hasText: 'Не удалось загрузить статистику книг.' })
  const checkCardWithoutStats = async () => {
    await expect(alert).toBeVisible()
    await expect(card.getByText('Тестовый автор', { exact: true })).toBeVisible()
    await expect(card.getByText(/Записано:|Последнее чтение:|Нет записей чтения/)).toHaveCount(0)
    await expect(card.getByRole('button', { name: /Открыть день чтения/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Последняя книга:/ })).toHaveCount(0)
  }
  await checkCardWithoutStats()
  const day = testInfo.project.name === 'phone' ? '2000-10-12' : '2000-10-11'
  const date = page.getByLabel('День чтения по Москве', { exact: true })
  await date.fill(day)
  await expect(page.getByText('За этот день записей чтения нет.')).toBeVisible()
  await card.getByRole('button', { name: `К записи чтения: ${book}`, exact: true }).click()
  await expect(bookPicker(page).locator('option:checked')).toHaveText(book)
  await expect(pages(page)).toBeFocused()
  await pages(page).fill('13')
  await save(page).click()
  await expect(totals(page).getByText(`${book}: 13 стр.`, { exact: true })).toBeVisible()
  await checkCardWithoutStats()
  const beforeRetry = statsReads
  await catalog.getByRole('button', { name: 'Повторить загрузку статистики', exact: true }).click()
  await expect.poll(() => statsReads).toBeGreaterThan(beforeRetry)
  await checkCardWithoutStats()
  await expect(date).toHaveValue(day)
  await page.reload()
  await checkCardWithoutStats()
  await date.fill(day)
  await expect(totals(page).getByText(`${book}: 13 стр.`, { exact: true })).toBeVisible()
  expect(readingWrites).toBe(1)
})

test('shows per-book reading totals, keeps input available during a stats outage, and updates after deletion', async ({ page }, info) => {
  const statsUrl = '**/api/reading/book-stats'
  await page.route(statsUrl, route => route.fulfill({ status: 503, json: {} }))
  await openBooks(page)
  const book = await newBook(page)
  const unread = await newBook(page)
  const catalog = page.getByRole('region', { name: 'Мои книги' })
  const card = catalog.getByRole('listitem').filter({ hasText: book.split(' · ')[0] })
  const unreadCard = catalog.getByRole('listitem').filter({ hasText: unread.split(' · ')[0] })
  const day = page.getByLabel('День чтения по Москве', { exact: true })
  const year = info.project.name === 'phone' ? '1946' : '1947'
  const latest = `${year}-10-15`
  const older = `${year}-10-14`
  const count = (n: number) => card.getByText(`Дней с чтением: ${n}`, { exact: true })
  const records = (n: number) => card.getByText(`Записей чтения: ${n}`, { exact: true })
  await expect(catalog.getByText('Не удалось загрузить статистику книг.')).toBeVisible()
  await expect(card.getByText('Нет записей чтения', { exact: true })).toHaveCount(0)
  await expect(card.getByText(/^Дней с чтением:/)).toHaveCount(0)
  const firstRead = card.getByText(/^Первое чтение:/).locator('time')
  await expect(card.getByText(/^Записей чтения:/)).toHaveCount(0)
  await expect(firstRead).toHaveCount(0)
  await day.fill(latest)
  await bookPicker(page).selectOption({ label: book })
  await pages(page).fill('18')
  await save(page).click()
  await expect(totals(page).getByText(`${book}: 18 стр.`, { exact: true })).toBeVisible()

  await page.unroute(statsUrl)
  await catalog.getByRole('button', { name: 'Повторить загрузку статистики' }).click()
  await expect(card.getByText('Записано: 18 стр.', { exact: false })).toBeVisible()
  await expect(card.getByText(/Последнее чтение:/).locator('time')).toHaveAttribute('datetime', latest)
  await expect(firstRead).toHaveAttribute('datetime', latest)
  await expect(unreadCard.getByText(/^Первое чтение:/)).toHaveCount(0)
  await expect(unreadCard.getByText('Нет записей чтения', { exact: true })).toBeVisible()
  await expect(unreadCard.getByText('Дней с чтением: 0', { exact: true })).toBeVisible()
  await expect(unreadCard.getByText('Записей чтения: 0', { exact: true })).toBeVisible()
  await expect(records(1)).toBeVisible()
  await expect(count(1)).toBeVisible()
  await day.fill(older)
  await pages(page).fill('7')
  await save(page).click()
  await expect(card.getByText('Записано: 25 стр.', { exact: false })).toBeVisible()
  await expect(count(2)).toBeVisible()
  await pages(page).fill('3')
  await save(page).click()
  await expect(card.getByText('Записано: 28 стр.', { exact: false })).toBeVisible()
  await expect(count(2)).toBeVisible()
  await expect(records(3)).toBeVisible()
  await expect(firstRead).toHaveAttribute('datetime', older)
  await expect(firstRead).toHaveText(`14.10.${year}`)
  await expect(card.getByText(/Последнее чтение:/).locator('time')).toHaveAttribute('datetime', latest)

  const details = page.locator('#reading-entry-details')
  await details.locator('summary').click()
  await page.getByRole('button', { name: `Удалить запись чтения: ${book} (3 стр.)`, exact: true }).click()
  await page.getByRole('button', { name: 'Да, удалить запись чтения', exact: true }).click()
  await expect(records(2)).toBeVisible()
  await expect(count(2)).toBeVisible()
  await expect(firstRead).toHaveAttribute('datetime', older)
  await expect(day).toHaveValue(older)
  await expect(totals(page).getByText(`${book}: 7 стр.`, { exact: true })).toBeVisible()
  await day.fill(latest)
  await expect(totals(page).getByText(`${book}: 18 стр.`, { exact: true })).toBeVisible()
  if ((await details.getAttribute('open')) === null) await details.locator('summary').click()
  await page.getByRole('button', { name: `Удалить запись чтения: ${book} (18 стр.)`, exact: true }).click()
  await page.getByRole('button', { name: 'Да, удалить запись чтения', exact: true }).click()
  await expect(card.getByText('Записано: 7 стр.', { exact: false })).toBeVisible()
  await expect(count(1)).toBeVisible()
  await expect(records(1)).toBeVisible()
  await expect(day).toHaveValue(latest)
  await expect(card.getByText(/Последнее чтение:/).locator('time')).toHaveAttribute('datetime', older)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('shows zero progress until the first reading entry on the selected day', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await openBooks(page)
  const title = `Новая книга ${randomUUID().slice(0, 8)}`
  const author = 'Тестовый автор'
  const catalog = page.getByRole('region', { name: 'Мои книги' })
  const card = catalog.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) })
  const writes: unknown[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/reading' && request.method() === 'POST') {
      writes.push(request.postDataJSON())
    }
  })

  await page.getByLabel('Название', { exact: true }).fill(title)
  await page.getByLabel('Автор', { exact: true }).fill(author)
  await page.getByLabel('Статус', { exact: true }).selectOption('reading')
  await page.getByLabel('Страниц в книге (необязательно)').fill('100')
  await page.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
  const status = card.getByText('Читаю · 100 стр.', { exact: true })
  const empty = card.getByText('Нет записей чтения', { exact: true })
  const zeroProgress = card.getByText('По объёму книги: 0 из 100 стр. (0%)', { exact: true })
  const recordedProgress = card.getByText('По объёму книги: 12 из 100 стр. (12%)', { exact: true })
  await expect(status).toBeVisible()
  await expect(empty).toBeVisible()
  await expect(zeroProgress).toBeVisible()
  await expect(card.getByText(/Записано:|Последнее чтение:/)).toHaveCount(0)
  await expect(card.locator('time')).toHaveCount(0)

  const selectedDay = '2001-04-03'
  const day = page.getByLabel('День чтения по Москве', { exact: true })
  await day.fill(selectedDay)
  await expect(day).toHaveValue(selectedDay)
  const label = `${title} · ${author}`
  await bookPicker(page).selectOption({ label })
  const bookId = await bookPicker(page).inputValue()
  await pages(page).fill('12')
  expect(writes).toEqual([])
  await save(page).click()
  await expect(totals(page).getByText(`${label}: 12 стр.`, { exact: true })).toBeVisible()

  const expectRecorded = async () => {
    await expect(status).toBeVisible()
    await expect(card.getByText(/^Записано: 12 стр\. · Последнее чтение:/)).toBeVisible()
    await expect(card.getByText(/Последнее чтение:/).locator('time')).toHaveAttribute('datetime', selectedDay)
    await expect(card.getByText(/Последнее чтение:/).locator('time')).toHaveText('03.04.2001')
    await expect(recordedProgress).toBeVisible()
    await expect(empty).toHaveCount(0)
    await expect(zeroProgress).toHaveCount(0)
  }
  await expectRecorded()
  await expect(day).toHaveValue(selectedDay)
  await page.reload()
  await expectRecorded()
  expect(writes).toEqual([expect.objectContaining({ book_id: bookId, day: selectedDay, pages: 12 })])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('keeps a previously finished book separate from its journal history', async ({ page }) => {
  await openBooks(page)
  const title = `Ранее прочитанная ${randomUUID().slice(0, 8)}`
  const author = 'Автор прочитанной книги'
  const other = await newBook(page)
  const catalog = page.getByRole('region', { name: 'Мои книги' })
  const card = catalog.getByRole('listitem').filter({ hasText: title })
  const otherCard = catalog.getByRole('listitem').filter({ hasText: other.split(' · ')[0] })
  await page.getByLabel('Название', { exact: true }).fill(title)
  await page.getByLabel('Автор', { exact: true }).fill(author)
  await page.getByLabel('Статус', { exact: true }).selectOption('finished')
  await page.getByLabel('Страниц в книге (необязательно)').fill('320')
  await page.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
  const status = card.getByText('Прочитана · 320 стр.', { exact: true })
  const noHistory = card.getByText('Нет записей чтения', { exact: true })
  const noteText = 'Можно отметить книгу прочитанной без записей в журнале.'
  const note = card.getByText(noteText, { exact: true })
  await expect(status).toBeVisible()
  await expect(noHistory).toBeVisible()
  await expect(note).toBeVisible()
  await expect(otherCard.getByText('Нет записей чтения', { exact: true })).toBeVisible()
  await expect(otherCard.getByText(noteText, { exact: true })).toHaveCount(0)
  await expect(card.getByText(/Записано:|Последнее чтение:/)).toHaveCount(0)
  await expect(card.locator('time')).toHaveCount(0)

  const day = page.getByLabel('День чтения по Москве', { exact: true })
  await day.fill('2001-04-04')
  await bookPicker(page).selectOption({ label: other })
  await pages(page).fill('9')
  await save(page).click()
  await expect(otherCard.getByText('Записано: 9 стр.', { exact: false })).toBeVisible()
  await expect(noHistory).toBeVisible()
  await expect(card.locator('time')).toHaveCount(0)

  await day.fill('2001-04-02')
  await bookPicker(page).selectOption({ label: `${title} · ${author}` })
  await pages(page).fill('12')
  await save(page).click()
  await expect(card.getByText('Записано: 12 стр.', { exact: false })).toBeVisible()
  await expect(card.getByText(/Последнее чтение:/).locator('time')).toHaveAttribute('datetime', '2001-04-02')
  await expect(otherCard.getByText(/Последнее чтение:/).locator('time')).toHaveAttribute('datetime', '2001-04-04')
  await expect(status).toBeVisible()
  await expect(noHistory).toHaveCount(0)
  await expect(note).toHaveCount(0)

  await page.reload()
  await expect(card.getByText('Записано: 12 стр.', { exact: false })).toBeVisible()
  await expect(card.getByText(/Последнее чтение:/).locator('time')).toHaveAttribute('datetime', '2001-04-02')
  await expect(status).toBeVisible()
})

test('opens the reading form for a book from its card without saving', async ({ page }, testInfo) => {
  await openBooks(page)
  const first = await newBook(page)
  const second = await newBook(page)
  const day = page.getByLabel('День чтения по Москве', { exact: true })
  await day.fill('2001-08-03')
  await expect(pages(page)).toBeEnabled()
  await bookPicker(page).selectOption({ label: first })
  await pages(page).fill('16')

  const writes: { book_id: string; day: string; pages: number }[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/reading' && request.method() === 'POST') {
      writes.push(request.postDataJSON())
    }
  })
  const choose = page.getByRole('button', { name: `К записи чтения: ${second}`, exact: true })
  if (testInfo.project.name === 'phone') await choose.tap()
  else {
    await choose.focus()
    await page.keyboard.press('Enter')
  }
  await expect(bookPicker(page).locator('option:checked')).toHaveText(second)
  await expect(pages(page)).toBeFocused()
  await expect(pages(page)).toHaveValue('16')
  await expect(day).toHaveValue('2001-08-03')
  expect(writes).toHaveLength(0)
  const selectedId = await bookPicker(page).inputValue()
  await save(page).click()
  await expect(totals(page).getByText(`${second}: 16 стр.`, { exact: true })).toBeVisible()
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({ book_id: selectedId, day: '2001-08-03', pages: 16 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('uses the server Moscow day for Today and Yesterday when the device is behind', async ({ page }) => {
  const skew = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)
  await page.clock.setFixedTime(skew)
  await openBooks(page)
  const readDate = page.getByLabel('День чтения по Москве', { exact: true })
  const habitDate = page.getByLabel('День по Москве:', { exact: true })
  const yesterday = page.getByRole('button', { name: 'Вчера', exact: true })
  const todayButton = page.getByRole('button', { name: 'Сегодня', exact: true })
  await expect(readDate).toBeVisible()
  const serverDay = await readDate.inputValue()
  expect(serverDay > skew.toISOString().slice(0, 10)).toBe(true)
  const previous = new Date(`${serverDay}T12:00:00Z`)
  previous.setUTCDate(previous.getUTCDate() - 1)
  const yesterdayByServer = previous.toISOString().slice(0, 10)

  await yesterday.click()
  await expect(readDate).toHaveValue(yesterdayByServer)
  await expect(readDate).toHaveAttribute('max', serverDay)
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  await expect(habitDate).toHaveValue(yesterdayByServer)
  await expect(habitDate).toHaveAttribute('max', serverDay)

  await todayButton.click()
  await expect(habitDate).toHaveValue(serverDay)
  await yesterday.click()
  await expect(habitDate).toHaveValue(yesterdayByServer)
  await page.getByRole('link', { name: 'Открыть книги', exact: true }).click()
  await expect(readDate).toHaveValue(yesterdayByServer)
  await expect(readDate).toHaveAttribute('max', serverDay)
  await todayButton.click()
  await expect(readDate).toHaveValue(serverDay)
})

test('expands period pages by book, independently of daily totals and catalogue errors', async ({ page }, testInfo) => {
  await openBooks(page)
  const first = await newBook(page)
  const second = await newBook(page)
  const month = testInfo.project.name === 'phone' ? '11' : '07'
  const journalDay = page.getByLabel('День чтения по Москве', { exact: true })
  for (const [day, book, count] of [['03', first, '19'], ['17', first, '4'], ['20', second, '5']]) {
    await journalDay.fill(`1997-${month}-${day}`)
    await bookPicker(page).selectOption({ label: book })
    await pages(page).fill(count)
    await save(page).click()
    await expect(totals(page).getByText(`${book}: ${count} стр.`, { exact: true })).toBeVisible()
  }

  let catalogueRequests = 0
  const summaryReads: string[] = []
  const readingWrites: string[] = []
  page.on('request', request => {
    const { pathname, search } = new URL(request.url())
    if (pathname === '/api/reading/summary' && request.method() === 'GET') summaryReads.push(search)
    if (pathname.startsWith('/api/reading') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      readingWrites.push(pathname)
    }
  })
  await page.route(/\/api\/books$/, async route => {
    if (route.request().method() !== 'GET') return route.continue()
    catalogueRequests += 1
    if (catalogueRequests === 1) await route.fulfill({ status: 503, json: {} })
    else await route.continue()
  })
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const dayPicker = page.getByLabel('День по Москве:', { exact: true })
  const summary = page.getByRole('region', { name: 'Сводка чтения', exact: true })
  const total = summary.getByText(/^Всего:/)
  const bookCount = summary.getByText(/^Книг с чтением:/)
  const toggle = summary.getByRole('button', { name: 'Итоги по книгам', exact: true })
  const list = summary.getByRole('list', { name: 'Страницы по книгам за период' })
  const rowFor = (book: string) => list.getByRole('listitem').filter({ hasText: book })
  const endDay = `1997-${month}-20`
  const range = summary.getByText(/^Период по Москве:/).locator('time')
  const week = summary.getByRole('button', { name: '7 дней', exact: true })
  async function expectSameWeek() {
    await expect(dayPicker).toHaveValue(endDay)
    await expect(week).toHaveAttribute('aria-pressed', 'true')
    await expect(range).toHaveCount(2)
    await expect(range.first()).toHaveAttribute('datetime', `1997-${month}-14`)
    await expect(range.last()).toHaveAttribute('datetime', endDay)
    await expect(total).toHaveText('Всего: 9 стр.')
    await expect(bookCount).toHaveText('Книг с чтением: 2')
    expect(summaryReads).toEqual([`?days=7&end=${endDay}`])
    expect(readingWrites).toEqual([])
  }
  await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
  await expectSameWeek()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(catalogueRequests).toBe(0)
  await toggle.click()
  await expect(summary.getByRole('alert')).toHaveText('Не удалось загрузить названия книг.')
  await expect(list).toHaveCount(0)
  await expectSameWeek()
  await summary.getByRole('button', { name: 'Повторить загрузку названий книг' }).click()
  await expect(rowFor(first)).toHaveText(`${first}: 4 стр.`)
  await expect(rowFor(second)).toHaveText(`${second}: 5 стр.`)
  await expect(summary.getByRole('alert')).toHaveCount(0)
  await expectSameWeek()
  expect(catalogueRequests).toBe(2)

  await summary.getByRole('button', { name: '30 дней', exact: true }).click()
  await expect(total).toHaveText('Всего: 28 стр.')
  await expect(rowFor(first)).toHaveText(`${first}: 23 стр.`)
  await expect(rowFor(second)).toHaveText(`${second}: 5 стр.`)
  await dayPicker.fill(`1997-${month}-02`)
  await expect(summary.getByText('За этот период нет записей по книгам.')).toBeVisible()
  await expect(total).toHaveText('Всего: 0 стр.')
  await expect(bookCount).toHaveText('Книг с чтением: 0')
  await expect(list).toHaveCount(0)

  await page.route(/\/api\/reading\/summary\?/, async route => {
    const response = await route.fetch()
    const { book_totals: _bookTotals, ...legacySummary } = await response.json()
    await route.fulfill({ response, json: legacySummary })
  })
  await dayPicker.fill(`1997-${month}-20`)
  await expect(total).toHaveText('Всего: 28 стр.')
  await expect(toggle).toHaveCount(0)
  await expect(bookCount).toHaveCount(0)
  await summary.getByText('Чтение по дням', { exact: true }).click()
  await expect(summary.getByRole('list', { name: 'Дни чтения' }).getByRole('listitem')).toHaveCount(30)
})

test('ranks period books by descending pages and keeps ties and daily totals stable', async ({page},info) => {
  await openBooks(page)
  const first=await newBook(page)
  const second=await newBook(page)
  const third=await newBook(page)
  const month=info.project.name==='phone'?'04':'02'
  const earlier=`1996-${month}-03`
  const day=`1996-${month}-20`
  const date=page.getByLabel('День чтения по Москве',{exact:true})
  const ids=new Map<string,string>()
  for (const [when,book,count] of [[earlier,first,'19'],[day,first,'4'],[day,second,'7'],[day,third,'7']]) {
    await date.fill(when)
    const [id]=await bookPicker(page).selectOption({label:book})
    ids.set(book,id)
    await pages(page).fill(count)
    await save(page).click()
    await expect(totals(page).getByText(`${book}: ${count} стр.`,{exact:true})).toBeVisible()
  }
  await expect(page.getByText('За день: 18 стр.',{exact:true})).toBeVisible()
  const linked=[second,third].sort((a,b)=>ids.get(a)! < ids.get(b)! ? -1 : 1)
  const equal=linked.map(book=>`${book}: 7 стр.`)
  await page.getByRole('link',{name:'Привычки',exact:true}).click()
  const summary=page.getByRole('region',{name:'Сводка чтения',exact:true})
  await summary.getByRole('button',{name:'Сводка чтения',exact:true}).click()
  await summary.getByRole('button',{name:'Итоги по книгам',exact:true}).click()
  const rows=summary.getByRole('list',{name:'Страницы по книгам за период'}).getByRole('listitem')
  await expect(rows).toHaveText([...equal,`${first}: 4 стр.`])
  await summary.getByRole('button',{name:'30 дней',exact:true}).click()
  await expect(summary.getByText('Всего: 37 стр.',{exact:true})).toBeVisible()
  await expect(rows).toHaveText([`${first}: 23 стр.`,...equal])
  await summary.getByText('Чтение по дням',{exact:true}).click()
  const dayRow=summary.getByRole('list',{name:'Дни чтения',exact:true}).getByRole('listitem')
    .filter({has:page.getByRole('button',{name:`Открыть день чтения 20.${month}.1996`,exact:true})})
  await expect(dayRow.getByText('18 стр.',{exact:true})).toBeVisible()
  await summary.getByRole('button',{name:'7 дней',exact:true}).click()
  await expect(rows).toHaveText([...equal,`${first}: 4 стр.`])
  await expect(summary.getByText('Всего: 18 стр.',{exact:true})).toBeVisible()
})


test('keeps book names before pages and right-aligns different totals at 320px', async ({page},info) => {
  await page.setViewportSize({width:320,height:720})
  await openBooks(page)
  const long = await newBook(page, 'Длинное название ' + 'Кириллическоесловобезпробелов'.repeat(4) + ' ' + info.project.name)
  const short = await newBook(page)
  const month = info.project.name === 'phone' ? '08' : '06'
  const day = `1995-${month}-21`
  await page.getByLabel('День чтения по Москве',{exact:true}).fill(day)
  for (const [label, count] of [[long,2147483647],[short,8]] as const) {
    await bookPicker(page).selectOption({label})
    await pages(page).fill(String(count))
    await save(page).click()
    await expect(totals(page).getByText(`${label}: ${count.toLocaleString('ru-RU')} стр.`,{exact:true})).toBeVisible()
  }
  await page.getByRole('link',{name:'Привычки',exact:true}).click()
  const summary=page.getByRole('region',{name:'Сводка чтения',exact:true})
  await summary.getByRole('button',{name:'Сводка чтения',exact:true}).click()
  await summary.getByRole('button',{name:'Итоги по книгам',exact:true}).click()
  const list=summary.getByRole('list',{name:'Страницы по книгам за период',exact:true})
  const rows=list.getByRole('listitem')
  await expect(rows).toHaveText([`${long}: 2 147 483 647 стр.`, `${short}: 8 стр.`])
  for (const fontSize of ['', '20px']) {
    await list.evaluate((element,size)=>{ element.style.fontSize=size },fontSize)
    const layout=await rows.evaluateAll(items=>items.map(item=>{
      const [label, amount]=Array.from(item.children)
      const name=label.getBoundingClientRect()
      const pages=amount.getBoundingClientRect()
      const row=item.getBoundingClientRect()
      const textRange=document.createRange()
      textRange.selectNodeContents(amount)
      const rightmostDigitOrUnit=Math.max(...Array.from(textRange.getClientRects(),rect=>rect.right))
      return {nameHeight:name.height, nameWidth:name.width, pagesHeight:pages.height, nameRight:name.right,
        pagesLeft:pages.left, pagesRight:pages.right, rowRight:row.right, rowWidth:row.width, rightmostDigitOrUnit}
    }))
    expect(layout[0].nameHeight).toBeGreaterThan(layout[0].pagesHeight)
    for (const row of layout) {
      expect(row.nameWidth).toBeGreaterThanOrEqual(row.rowWidth*0.4)
      expect(row.pagesLeft).toBeGreaterThan(row.nameRight)
      expect(row.pagesRight).toBeLessThanOrEqual(row.rowRight)
      expect(row.rightmostDigitOrUnit).toBeLessThanOrEqual(row.rowRight+0.5)
    }
    expect(layout[0].pagesRight).toBeCloseTo(layout[1].pagesRight)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  }
})

test('opens the exact book from its period row without leaving the selected day or writing', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await openBooks(page)
  const title = `Один заголовок ${randomUUID().slice(0, 8)}`
  const day = info.project.name === 'phone' ? '1994-09-10' : '1994-03-10'
  await page.getByLabel('День чтения по Москве', { exact: true }).fill(day)
  for (const [author, status, length, count] of [['Первый автор', 'reading', '120', '7'], ['Второй автор', 'finished', '240', '9']]) {
    await page.getByLabel('Название', { exact: true }).fill(title)
    await page.getByLabel('Автор', { exact: true }).fill(author)
    await page.getByLabel('Статус', { exact: true }).selectOption(status)
    await page.getByLabel('Страниц в книге (необязательно)').fill(length)
    await page.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await bookPicker(page).selectOption({ label: `${title} · ${author}` })
    await pages(page).fill(count)
    await save(page).click()
    await expect(totals(page).getByText(`${title} · ${author}: ${count} стр.`, { exact: true })).toBeVisible()
  }
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(request.url())
  })
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  const summary = page.getByRole('region', { name: 'Сводка чтения', exact: true })
  await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
  await summary.getByRole('button', { name: 'Итоги по книгам', exact: true }).click()
  const first = summary.getByRole('button', { name: `Карточка книги: ${title} · Первый автор`, exact: true })
  const second = summary.getByRole('button', { name: `Карточка книги: ${title} · Второй автор`, exact: true })
  await first.focus()
  await page.keyboard.press('Enter')
  await expect(first).toHaveAttribute('aria-expanded', 'true')
  await expect(first).toBeFocused()
  await expect(summary.getByText('Читаю', { exact: true })).toBeVisible()
  await expect(summary.getByText('120', { exact: true })).toBeVisible()
  await expect(summary.getByText('240', { exact: true })).toHaveCount(0)
  await second.click()
  await expect(first).toHaveAttribute('aria-expanded', 'false')
  await expect(second).toHaveAttribute('aria-expanded', 'true')
  await expect(summary.getByText('Прочитана', { exact: true })).toBeVisible()
  await expect(summary.getByText('240', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await second.click()
  await expect(second).toHaveAttribute('aria-expanded', 'false')
  await expect(summary.getByText('240', { exact: true })).toHaveCount(0)
  await expect(summary.getByText('Всего: 16 стр.', { exact: true })).toBeVisible()
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([])
})

test('suggests the last book only with unambiguous statistics and an empty journal draft', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const books = [
    { id: 'older-book', title: 'Книга из прошлого', author: 'Первый автор' },
    { id: 'last-book', title: 'Последняя книга журнала', author: 'Второй автор' },
  ].map(book => ({ ...book, status: 'reading', total_pages: null, revision: 1 }))
  await page.route(/\/api\/books$/, route => route.fulfill({ json: books }))
  let mode: 'empty' | 'tie' | 'error' | 'latest' = 'empty'
  const day = '1993-11-16'
  await page.route('**/api/reading/book-stats', async route => {
    if (mode === 'error') return route.fulfill({ status: 503, json: {} })
    return route.fulfill({ json: mode === 'empty' ? [] : [
      { book_id: 'older-book', pages: 9, last_read_day: mode === 'tie' ? '1993-11-15' : '1993-11-11' },
      { book_id: 'last-book', pages: 12, last_read_day: '1993-11-15' },
    ] })
  })
  await openBooks(page)
  const date = page.getByLabel('День чтения по Москве', { exact: true })
  await date.fill(day)
  const suggestion = page.getByRole('button', { name: 'Последняя книга: Последняя книга журнала · Второй автор', exact: true })
  const view = page.getByRole('region', { name: 'Мои книги', exact: true })
  const empty = page.getByText('За этот день записей чтения нет.', { exact: true })
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(request.method())
  })
  await expect(view.getByText('Нет записей чтения', { exact: true })).toHaveCount(2)
  await expect(suggestion).toHaveCount(0)

  async function reopen(next: typeof mode) {
    await page.getByRole('link', { name: 'Привычки', exact: true }).click()
    mode = next
    await page.getByRole('link', { name: 'Книги', exact: true }).click()
    await expect(date).toHaveValue(day)
  }

  await reopen('tie')
  await expect(view.getByText(/Записано: 12 стр\./)).toBeVisible()
  await expect(suggestion).toHaveCount(0)
  await reopen('error')
  await expect(view.getByRole('alert')).toHaveText('Не удалось загрузить статистику книг.')
  await expect(suggestion).toHaveCount(0)
  await expect(bookPicker(page)).toBeEnabled()
  await bookPicker(page).selectOption('older-book')
  await pages(page).fill('19')
  mode = 'latest'
  await view.getByRole('button', { name: 'Повторить загрузку статистики' }).click()
  await expect(view.getByText(/Записано: 12 стр\./)).toBeVisible()
  await expect(bookPicker(page)).toHaveValue('older-book')
  await expect(pages(page)).toHaveValue('19')
  await expect(suggestion).toHaveCount(0)
  await bookPicker(page).selectOption('')
  await expect(suggestion).toHaveCount(0)
  await pages(page).clear()
  await expect(suggestion).toBeVisible()
  await expect(bookPicker(page)).toHaveValue('')
  await suggestion.click()
  await expect(bookPicker(page)).toHaveValue('last-book')
  await expect(pages(page)).toBeFocused()
  await expect(pages(page)).toHaveValue('')
  await expect(date).toHaveValue(day)
  await expect(empty).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(writes).toEqual([])
})

test('starts reading deletion confirmation on Cancel and restores focus to the same duplicate row', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await openBooks(page)
  const first = await newBook(page)
  const second = await newBook(page)
  const date = page.getByLabel('День чтения по Москве', { exact: true })
  const day = info.project.name === 'phone' ? '1991-10-12' : '1991-04-12'
  await date.fill(day)
  for (const [label, amount, cumulative] of [[first, '5', 5], [first, '5', 10], [second, '7', 17]] as const) {
    await bookPicker(page).selectOption({ label })
    await pages(page).fill(amount)
    await save(page).click()
    await expect(page.getByText(`За день: ${cumulative} стр.`, { exact: true })).toBeVisible()
  }
  await pages(page).fill('11')
  await page.getByText('Отдельные записи (3)', { exact: true }).click()
  const records = page.getByRole('list', { name: 'Записи чтения', exact: true })
  const duplicates = records.getByRole('listitem').filter({ hasText: `${first}: 5 стр.` })
  const filter = page.getByLabel('Фильтр записей по книге', { exact: true })
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(request.method())
  })
  for (const [i, filtered] of [[1, false], [0, true]] as const) {
    if (filtered) await filter.selectOption({ label: first })
    const row = duplicates.nth(i)
    const remove = row.getByRole('button', { name: `Удалить запись чтения: ${first} (5 стр.)`, exact: true })
    await row.getByRole('button', { name: `Исправить страницы: ${first} (5 стр.)`, exact: true }).focus()
    await page.keyboard.press('Tab')
    await expect(remove).toBeFocused()
    await page.keyboard.press('Enter')
    const confirmation = row.getByRole('group', { name: 'Подтверждение удаления записи чтения', exact: true })
    const cancel = confirmation.getByRole('button', { name: 'Отмена', exact: true })
    await expect(cancel).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(confirmation.getByRole('button', { name: 'Да, удалить запись чтения', exact: true })).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(cancel).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(remove).toBeFocused()
    await expect(confirmation).toHaveCount(0)
    await expect(records.getByRole('listitem')).toHaveCount(filtered ? 2 : 3)
  }
  await expect(filter.locator('option:checked')).toHaveText(first)
  await expect(pages(page)).toHaveValue('11')
  await expect(date).toHaveValue(day)
  await expect(page.getByText('За день: 17 стр.', { exact: true })).toBeVisible()
  expect(writes).toEqual([])
})

test('filters only the period breakdown by exact book and never changes the reading totals or day', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await openBooks(page)
  const title = 'Одинаковая книга ' + 'Длинноеназвание'.repeat(7) + randomUUID().slice(0, 5)
  const month = info.project.name === 'phone' ? '05' : '01'
  const day = `1992-${month}-28`
  const earlier = `1992-${month}-08`
  for (const [author, date, count] of [['Альфа', day, 8], ['Бета', day, 7], ['Гамма', earlier, 4]] as const) {
    await page.getByLabel('Название', { exact: true }).fill(title)
    await page.getByLabel('Автор', { exact: true }).fill(author)
    await page.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await page.getByLabel('День чтения по Москве', { exact: true }).fill(date)
    const label = `${title} · ${author}`
    await bookPicker(page).selectOption({ label })
    await pages(page).fill(String(count))
    await save(page).click()
    await expect(totals(page).getByText(`${label}: ${count} стр.`, { exact: true })).toBeVisible()
  }
  await page.getByLabel('День чтения по Москве', { exact: true }).fill(day)
  const writes: string[] = []
  const reads: string[] = []
  page.on('request', request => {
    const { pathname, search } = new URL(request.url())
    if (pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(pathname)
    if (pathname === '/api/reading/summary') reads.push(search)
  })
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const summary = page.getByRole('region', { name: 'Сводка чтения', exact: true })
  await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
  await summary.getByRole('button', { name: 'Итоги по книгам', exact: true }).click()
  const filter = summary.getByLabel('Фильтр итогов по книге')
  const bookCount = summary.getByText(/^Книг с чтением:/)
  const rows = summary.getByRole('list', { name: 'Страницы по книгам за период' }).getByRole('listitem')
  await expect(rows).toHaveCount(2)
  await expect(bookCount).toHaveText('Книг с чтением: 2')
  await expect(summary.getByText('Всего: 15 стр.', { exact: true })).toBeVisible()
  await summary.getByRole('button', { name: '30 дней', exact: true }).click()
  await expect(rows).toHaveCount(3)
  await expect(bookCount).toHaveText('Книг с чтением: 3')
  await expect(summary.getByText('Всего: 19 стр.', { exact: true })).toBeVisible()
  await summary.getByText('Чтение по дням', { exact: true }).click()
  const dailyRows = summary.getByRole('list', { name: 'Дни чтения', exact: true }).getByRole('listitem')
  const daily = await dailyRows.allTextContents()
  const range = await summary.locator('.habit-summary-range').textContent()
  const before = [...reads]
  await filter.selectOption({ label: `${title} · Бета` })
  await expect(rows).toHaveText([`${title} · Бета: 7 стр.`])
  await expect(bookCount).toHaveText('Книг с чтением: 3')
  await expect(summary.getByRole('button', { name: '30 дней', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(summary.getByText('Всего: 19 стр.', { exact: true })).toBeVisible()
  await expect(dailyRows).toHaveText(daily)
  await expect(summary.locator('.habit-summary-range')).toHaveText(range ?? '')
  await expect(page.getByLabel('День по Москве:', { exact: true })).toHaveValue(day)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await filter.selectOption('')
  await expect(rows).toHaveCount(3)
  await expect(bookCount).toHaveText('Книг с чтением: 3')
  expect(reads).toEqual(before)

  // The filters live on different screens but must retain independent choices.
  const alpha = `${title} · Альфа`
  const beta = `${title} · Бета`
  const habitsLink = page.getByRole('link', { name: 'Привычки', exact: true })
  const booksLink = page.getByRole('link', { name: 'Книги', exact: true })
  const journalFilter = page.getByLabel('Фильтр записей по книге', { exact: true })
  const journalRows = page.getByRole('list', { name: 'Записи чтения', exact: true }).locator('li > span')
  const openJournal = async () => {
    await booksLink.click()
    await expect(page.getByLabel('День чтения по Москве', { exact: true })).toHaveValue(day)
    await expect(page.getByText('За день: 15 стр.', { exact: true })).toBeVisible()
    await expect(totals(page).getByRole('listitem')).toHaveCount(2)
    await page.getByRole('button', { name: 'К отдельным записям', exact: true }).click()
  }

  await filter.selectOption({ label: alpha })
  const alphaId = await filter.inputValue()
  await expect(rows).toHaveText([`${alpha}: 8 стр.`])
  await expect(summary.getByText('Всего: 19 стр.', { exact: true })).toBeVisible()
  await openJournal()
  await expect(journalFilter).toHaveValue('')
  await expect(journalRows).toHaveText([`${beta}: 7 стр.`, `${alpha}: 8 стр.`])
  await journalFilter.selectOption({ label: beta })
  const betaId = await journalFilter.inputValue()
  expect(betaId).not.toBe(alphaId)
  await expect(journalRows).toHaveText([`${beta}: 7 стр.`])
  await expect(page.getByText('За день: 15 стр.', { exact: true })).toBeVisible()

  await habitsLink.click()
  await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
  await summary.getByRole('button', { name: '30 дней', exact: true }).click()
  await summary.getByRole('button', { name: 'Итоги по книгам', exact: true }).click()
  await expect(filter).toHaveValue(alphaId)
  await expect(rows).toHaveText([`${alpha}: 8 стр.`])
  await expect(summary.getByText('Всего: 19 стр.', { exact: true })).toBeVisible()
  await expect(page.getByLabel('День по Москве:', { exact: true })).toHaveValue(day)
  await openJournal()
  await expect(journalFilter).toHaveValue(betaId)
  await expect(journalRows).toHaveText([`${beta}: 7 стр.`])
  expect(writes).toEqual([])
})

test('explains the same server-day limit in habits and reading without focusing disabled controls', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.clock.setFixedTime(new Date('2099-01-02T00:15:00Z'))
  await openBooks(page)
  const hint = 'Будущие даты по Москве недоступны.'
  const reads: string[] = []
  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/')) {
      if (request.method() === 'GET') reads.push(pathname)
      else writes.push(pathname)
    }
  })
  let serverToday: string | null = null
  for (const [region, input] of [['День чтения', 'День чтения по Москве'], ['День привычек', 'День по Москве:']] as const) {
    if (region === 'День привычек') await page.getByRole('link', { name: 'Привычки', exact: true }).click()
    const group = page.getByRole('group', { name: region, exact: true })
    const date = group.getByLabel(input, { exact: true })
    const next = group.getByRole('button', { name: 'Следующий день', exact: true })
    const yesterday = group.getByRole('button', { name: 'Вчера', exact: true })
    const todayLabel = await date.getAttribute('max')
    expect(todayLabel).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(todayLabel).not.toBe('2099-01-02')
    if (serverToday) expect(todayLabel).toBe(serverToday)
    serverToday = todayLabel
    await expect(date).toHaveValue(serverToday!)
    await expect(group.getByText(hint, { exact: true })).toBeVisible()
    await expect(date).toHaveAccessibleDescription(hint)
    await expect(next).toBeDisabled()
    await yesterday.press('Enter')
    await expect(date).not.toHaveValue(serverToday!)
    await expect(next).toBeEnabled()
    await expect(group.getByText(hint, { exact: true })).toHaveCount(0)
    await next.press('Enter')
    await expect(date).toHaveValue(serverToday!)
    await expect(next).toBeDisabled()
    await expect(group.getByText(hint, { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  expect(reads).toContain('/api/reading')
  expect(writes).toEqual([])
})

test('recalculates the period after deleting the last reading record for one book', async ({ page }, testInfo) => {
  await openBooks(page)
  const removed = await newBook(page)
  const remaining = await newBook(page)
  const month = testInfo.project.name === 'phone' ? '11' : '10'
  const day = `2001-${month}-28`
  const earlier = `2001-${month}-25`
  const date = page.getByLabel('День чтения по Москве', { exact: true })
  for (const [label, selectedDay, amount] of [[remaining, earlier, 3], [removed, day, 7], [remaining, day, 11]] as const) {
    await date.fill(selectedDay)
    await bookPicker(page).selectOption({ label })
    await pages(page).fill(String(amount))
    await save(page).click()
    await expect(totals(page).getByText(`${label}: ${amount} стр.`, { exact: true })).toBeVisible()
  }

  const summary = page.getByRole('region', { name: 'Сводка чтения', exact: true })
  const books = summary.getByRole('list', { name: 'Страницы по книгам за период' }).getByRole('listitem')
  const dayRow = summary.getByRole('list', { name: 'Дни чтения', exact: true }).getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: `Открыть день чтения 28.${month}.2001`, exact: true }) })
  async function checkSummary(total: number, days: number, dayState: string, rows: string[]) {
    await page.getByRole('link', { name: 'Привычки', exact: true }).click()
    await expect(page.getByLabel('День по Москве:', { exact: true })).toHaveValue(day)
    await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
    await expect(summary.getByText(`Всего: ${total} стр.`, { exact: true })).toBeVisible()
    await expect(summary.getByText(`Дни с чтением: ${days}`, { exact: true })).toBeVisible()
    await expect(summary.getByText('Пропуски: 0', { exact: true })).toBeVisible()
    await expect(summary.getByText(`Дни без записи: ${7 - days}`, { exact: true })).toBeVisible()
    await summary.getByRole('button', { name: 'Итоги по книгам', exact: true }).click()
    await expect(books).toHaveText(rows)
    await summary.getByText('Чтение по дням', { exact: true }).click()
    await expect(dayRow.getByText(dayState, { exact: true })).toBeVisible()
  }

  async function deleteFromDay(book: string, amount: number) {
    await page.getByRole('link', { name: 'Книги', exact: true }).click()
    await expect(date).toHaveValue(day)
    const details = page.locator('.reading-totals details')
    if (await details.getAttribute('open') === null) await details.locator('summary').click()
    await page.getByRole('button', { name: `Удалить запись чтения: ${book} (${amount} стр.)`, exact: true }).click()
    await page.getByRole('button', { name: 'Да, удалить запись чтения', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Да, удалить запись чтения', exact: true })).toHaveCount(0)
  }

  await checkSummary(21, 2, '18 стр.', [`${remaining}: 14 стр.`, `${removed}: 7 стр.`])
  await deleteFromDay(removed, 7)
  await expect(totals(page).getByText(`${remaining}: 11 стр.`, { exact: true })).toBeVisible()
  await expect(totals(page).getByText(`${removed}: 7 стр.`, { exact: true })).toHaveCount(0)
  await checkSummary(14, 2, '11 стр.', [`${remaining}: 14 стр.`])
  await deleteFromDay(remaining, 11)
  await expect(page.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  await checkSummary(3, 1, 'Нет записи', [`${remaining}: 3 стр.`])
})

test('shows a corrected catalogue title in a historical summary without changing pages', async ({ page }, testInfo) => {
  await openBooks(page)
  const title = `Название с опечаткой ${randomUUID().slice(0, 8)}`
  const corrected = `Исправленная книга ${randomUUID().slice(0, 8)}`
  const before = await newBook(page, title)
  const other = await newBook(page)
  const after = `${corrected} · Тестовый автор`
  const day = testInfo.project.name === 'phone' ? '2003-10-19' : '2003-09-19'
  const journalDay = page.getByLabel('День чтения по Москве', { exact: true })
  await journalDay.fill(day)
  for (const [label, amount] of [[before, 12], [other, 5]] as const) {
    await bookPicker(page).selectOption({ label })
    await pages(page).fill(String(amount))
    await save(page).click()
    await expect(totals(page).getByText(`${label}: ${amount} стр.`, { exact: true })).toBeVisible()
  }

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && request.method() !== 'GET') writes.push(path)
  })
  const summary = page.getByRole('region', { name: 'Сводка чтения', exact: true })
  const rows = summary.getByRole('list', { name: 'Страницы по книгам за период' }).getByRole('listitem')
  async function checkSummary(label: string) {
    await page.getByRole('link', { name: 'Привычки', exact: true }).click()
    await expect(page.getByLabel('День по Москве:', { exact: true })).toHaveValue(day)
    await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
    await expect(summary.getByText('Всего: 17 стр.', { exact: true })).toBeVisible()
    await expect(summary.getByText('Дни с чтением: 1', { exact: true })).toBeVisible()
    await summary.getByRole('button', { name: 'Итоги по книгам', exact: true }).click()
    await expect(rows).toHaveText([`${label}: 12 стр.`, `${other}: 5 стр.`])
  }

  await checkSummary(before)
  await page.getByRole('link', { name: 'Книги', exact: true }).click()
  await expect(journalDay).toHaveValue(day)
  const catalog = page.getByRole('region', { name: 'Мои книги' })
  const card = catalog.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) })
  await card.getByRole('button', { name: `Изменить карточку: ${title}`, exact: true }).click()
  await card.getByLabel('Название книги', { exact: true }).fill(corrected)
  await card.getByRole('button', { name: 'Сохранить карточку', exact: true }).click()
  await expect(catalog.getByText('Карточка книги сохранена.', { exact: true })).toBeVisible()
  await expect(totals(page).getByText(`${after}: 12 стр.`, { exact: true })).toBeVisible()
  await checkSummary(after)
  await expect(summary.getByRole('button', { name: `Карточка книги: ${before}`, exact: true })).toHaveCount(0)
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatch(/^\/api\/books\/[^/]+\/metadata$/)
})

test('offers first book only after empty catalogue loads and focuses the preserved draft without writing', async ({ page }) => {
  let releaseCatalogue!: () => void
  const loadingCatalogue = new Promise<void>(resolve => { releaseCatalogue = resolve })
  let catalogueRequests = 0
  let bookCreated = false
  const writes: string[] = []
  await page.route(/\/api\/books$/, async route => {
    if (route.request().method() === 'GET') {
      catalogueRequests += 1
      if (catalogueRequests === 1) {
        await loadingCatalogue
        return route.fulfill({ status: 503, json: {} })
      }
      if (!bookCreated) return route.fulfill({ json: [] })
    } else {
      bookCreated = true
    }
    await route.continue()
  })
  page.on('request', request => {
    if (request.method() !== 'GET' && /\/api\/(books|reading)(\/|\?|$)/.test(request.url())) writes.push(request.method())
  })
  try {
    await openBooks(page)
    const journal = page.getByRole('region', { name: 'Записать чтение' })
    const action = journal.getByRole('button', { name: 'К первой книге', exact: true })
    await expect.poll(() => catalogueRequests).toBe(1)
    await expect(page.getByText('Загружаем книги…')).toBeVisible()
    await expect(action).toHaveCount(0)
    releaseCatalogue()
    await expect(page.getByText('Не удалось загрузить список книг.')).toBeVisible()
    await expect(action).toHaveCount(0)
    await expect(journal.getByText('Чтобы записать чтение', { exact: false })).toHaveCount(0)
    await page.getByRole('button', { name: 'Повторить загрузку книг' }).click()
    await expect(action).toBeVisible()

    const date = page.getByLabel('День чтения по Москве', { exact: true })
    const title = page.getByLabel('Название', { exact: true })
    const first = `Первая книга ${randomUUID().slice(0, 8)}`
    await date.fill('1974-04-15')
    await title.fill(first)
    await action.focus()
    await page.keyboard.press('Enter')
    await expect(title).toBeFocused()
    await expect(title).toHaveValue(first)
    await expect(date).toHaveValue('1974-04-15')
    expect(writes).toEqual([])

    const label = await newBook(page, first)
    await expect(action).toHaveCount(0)
    await bookPicker(page).selectOption({ label })
    await expect(pages(page)).toHaveValue('')
    expect(writes).toEqual(['POST'])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  } finally {
    releaseCatalogue()
  }
})

test('labels both reading summary dates as included when switching period by keyboard', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await openBooks(page)
  const book = await newBook(page)
  const year = testInfo.project.name === 'phone' ? 1974 : 1973
  const end = `${year}-01-07`
  const start30 = `${year - 1}-12-09`
  const start7 = `${year}-01-01`
  const journalDay = page.getByLabel('День чтения по Москве', { exact: true })
  for (const [day, amount] of [
    [`${year - 1}-12-08`, 17], [start30, 3], [start7, 5], [end, 7], [`${year}-01-08`, 23],
  ] as const) {
    await journalDay.fill(day)
    await bookPicker(page).selectOption({ label: book })
    await pages(page).fill(String(amount))
    await save(page).click()
    await expect(totals(page).getByText(`${book}: ${amount} стр.`, { exact: true })).toBeVisible()
  }

  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  await day.fill(end)
  const reading = page.getByRole('region', { name: 'Чтение', exact: true })
  await expect(reading.getByText('Выполнено · 7 стр.', { exact: true })).toBeVisible()
  const queries: string[] = []
  const writes: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname === '/api/reading/summary') queries.push(url.search)
    if (url.pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(url.pathname)
  })

  const summary = reading.getByRole('region', { name: 'Сводка чтения', exact: true })
  const toggle = summary.getByRole('button', { name: 'Сводка чтения', exact: true })
  await toggle.focus()
  await page.keyboard.press('Enter')
  const range = summary.getByText(/Период по Москве:.*обе даты включены/)
  await expect(range).toBeVisible()
  const visibleRange = () => range.evaluate(el => {
    const copy = el.cloneNode(true) as HTMLElement
    copy.querySelectorAll('.sr-only').forEach(node => node.remove())
    return copy.textContent?.replace(/\s+/g, ' ').trim()
  })
  const assertCompact = async (start: string, last: string, short: string, fullStart: string, fullLast: string) => {
    const startTime = range.locator(`time[datetime="${start}"]`)
    await expect(startTime.locator('[aria-hidden="true"]')).toHaveText(short)
    await expect(startTime.locator('.sr-only:not([aria-hidden])')).toHaveText(fullStart)
    await expect(range.locator(`time[datetime="${last}"]`)).toHaveText(fullLast)
    expect(await visibleRange()).toBe(`Период по Москве: ${short} – ${fullLast} · обе даты включены`)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await assertCompact(start7, end, '01', `01.01.${year}`, `07.01.${year}`)
  await expect(summary.getByText('Всего: 12 стр.', { exact: true })).toBeVisible()

  const period30 = summary.getByRole('button', { name: '30 дней', exact: true })
  await period30.focus()
  await page.keyboard.press('Space')
  await expect(period30).toBeFocused()
  await expect(period30).toHaveAttribute('aria-pressed', 'true')
  await expect(range).toBeVisible()
  await expect(range.locator('time[datetime]').first()).toHaveAttribute('datetime', start30)
  await expect(range.locator('time[datetime]').last()).toHaveAttribute('datetime', end)
  expect(await visibleRange()).toBe(`Период по Москве: 09.12.${year - 1} – 07.01.${year} · обе даты включены`)
  await expect(summary.getByText('Всего: 15 стр.', { exact: true })).toBeVisible()
  await expect(day).toHaveValue(end)
  const late = `${year}-01-31`
  await day.fill(late)
  await expect(summary.getByText('Всего: 30 стр.', { exact: true })).toBeVisible()
  await expect(period30).toHaveAttribute('aria-pressed', 'true')
  await assertCompact(`${year}-01-02`, late, '02', `02.01.${year}`, `31.01.${year}`)
  await expect(day).toHaveValue(late)
  expect(queries).toEqual([`?days=7&end=${end}`, `?days=30&end=${end}`, `?days=30&end=${late}`])
  expect(writes).toEqual([])
})

test('returns focus to the same reading entry after cancelling a page correction', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await openBooks(page)
  const book = await newBook(page)
  const selected = info.project.name === 'phone' ? '1982-05-13' : '1981-05-13'
  const date = page.getByLabel('День чтения по Москве', { exact: true })
  await date.fill(selected)
  await bookPicker(page).selectOption({ label: book })
  for (const count of [1, 2]) {
    await pages(page).fill('11')
    await save(page).click()
    await expect(totals(page).getByText(`${book}: ${11 * count} стр.`, { exact: true })).toBeVisible()
  }
  await page.getByText('Отдельные записи (2)', { exact: true }).click()
  const entries = page.getByRole('list', { name: 'Записи чтения', exact: true }).getByRole('listitem')
  await expect(entries).toHaveCount(2)
  const correctionName = `Исправить страницы: ${book} (11 стр.)`
  const first = entries.nth(0).getByRole('button', { name: correctionName, exact: true })
  const second = entries.nth(1).getByRole('button', { name: correctionName, exact: true })
  await expect(first).toBeVisible()
  await expect(second).toBeVisible()
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/reading') && !['GET', 'HEAD'].includes(request.method())) {
      writes.push(request.method())
    }
  })
  await second.press('Enter')
  const field = page.getByLabel('Исправленное число страниц', { exact: true })
  await expect(field).toHaveValue('11')
  await field.fill('27')
  const cancel = entries.nth(1).getByRole('button', { name: 'Отмена', exact: true })
  if (info.project.name === 'phone') await cancel.tap()
  else await cancel.press('Enter')
  await expect(field).toHaveCount(0)
  await expect(second).toBeFocused()
  await expect(first).not.toBeFocused()
  await expect(date).toHaveValue(selected)
  await expect(totals(page).getByText(`${book}: 22 стр.`, { exact: true })).toBeVisible()
  await second.press('Enter')
  await expect(field).toHaveValue('11')
  expect(writes).toEqual([])
})

test('reopens the same filtered book with the keyboard without resetting the reading summary', async ({page},info) => {
  await page.setViewportSize({width:320,height:720})
  await openBooks(page)
  // Both projects share one seeded database; reserve two nonoverlapping 30-day windows.
  const day=info.project.name==='phone'?'1988-10-24':'1988-04-24'
  const first=await newBook(page)
  const second=await newBook(page)
  await page.getByLabel('День чтения по Москве',{exact:true}).fill(day)
  for (const [label,count] of [[first,6],[second,11]] as const) {
    await bookPicker(page).selectOption({label})
    await pages(page).fill(String(count))
    await save(page).click()
    await expect(totals(page).getByText(`${label}: ${count} стр.`,{exact:true})).toBeVisible()
  }

  const writes:string[]=[]
  const reads:string[]=[]
  page.on('request',req=>{
    const url=new URL(req.url())
    if (url.pathname.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(req.method())) writes.push(url.pathname)
    if (url.pathname==='/api/reading/summary') reads.push(url.search)
  })
  await page.getByRole('link',{name:'Привычки',exact:true}).click()
  const date=page.getByLabel('День по Москве:',{exact:true})
  const summary=page.getByRole('region',{name:'Сводка чтения',exact:true})
  await summary.getByRole('button',{name:'Сводка чтения',exact:true}).press('Enter')
  const period=summary.getByRole('button',{name:'30 дней',exact:true})
  const response=page.waitForResponse(res=>{
    const url=new URL(res.url())
    return url.pathname==='/api/reading/summary'&&url.searchParams.get('days')==='30'&&url.searchParams.get('end')===day
  })
  await period.press('Enter')
  expect((await response).ok()).toBe(true)
  await summary.getByRole('button',{name:'Итоги по книгам',exact:true}).press('Enter')
  const rows=summary.getByRole('list',{name:'Страницы по книгам за период',exact:true}).getByRole('listitem')
  await expect(rows).toHaveText([`${second}: 11 стр.`,`${first}: 6 стр.`])
  const filter=summary.getByLabel('Фильтр итогов по книге')
  await filter.selectOption({label:first})
  const selected=await filter.inputValue()
  expect(selected).not.toBe('')
  const book=summary.getByRole('button',{name:`Карточка книги: ${first}`,exact:true})
  const preview=summary.getByText('Страниц в книге',{exact:true})
  const range=summary.getByText(/^Период по Москве:/).locator('time')
  const labels=info.project.name==='phone'?['25.09.1988','24.10.1988']:['26.03.1988','24.04.1988']
  const before=[...reads]
  await filter.focus()
  await page.keyboard.press('Tab')
  await expect(book).toBeFocused()
  for (const [key,expanded] of [['Enter',true],['Space',false],['Enter',true]] as const) {
    await page.keyboard.press(key)
    await expect(book).toHaveAttribute('aria-expanded',String(expanded))
    await expect(book).toBeFocused()
    if (expanded) await expect(preview).toBeVisible()
    else await expect(preview).toHaveCount(0)
    await expect(rows).toHaveCount(1)
    await expect(summary.getByRole('button',{name:`Карточка книги: ${second}`,exact:true})).toHaveCount(0)
    await expect(filter).toHaveValue(selected)
    await expect(period).toHaveAttribute('aria-pressed','true')
    await expect(range).toHaveText(labels)
    await expect(summary.getByText('Всего: 17 стр.',{exact:true})).toBeVisible()
    await expect(date).toHaveValue(day)
  }
  expect(reads).toEqual(before)
  expect(writes).toEqual([])
})

test('filters displayed reading days without changing totals or writing records', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 700 })
  const month = phone ? '10' : '04'
  const firstDay = phone ? '1985-09-26' : '1985-03-27'
  const firstLabel = phone ? '26.09.1985' : '27.03.1985'
  const end = `1985-${month}-25`
  const skip = `1985-${month}-23`
  const emptyEnd = phone ? '1985-12-30' : '1985-06-30'

  await openBooks(page)
  const first = await newBook(page)
  const second = await newBook(page)
  const readingDate = page.getByLabel('День чтения по Москве', { exact: true })
  for (const [date, book, count, dayTotal] of [
    [firstDay, first, '2', '2'], [firstDay, first, '3', '5'], [firstDay, first, '6', '11'],
    [end, second, '2', '2'], [end, second, '3', '5'],
  ]) {
    await readingDate.fill(date)
    await bookPicker(page).selectOption({ label: book })
    await pages(page).fill(count)
    await save(page).click()
    await expect(totals(page).getByText(`${book}: ${dayTotal} стр.`, { exact: true })).toBeVisible()
  }

  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  const card = page.getByRole('region', { name: 'Чтение', exact: true })
  await day.fill(skip)
  await card.getByRole('button', { name: 'Не читал', exact: true }).click()
  await expect(card.getByRole('status')).toHaveText('Не выполнено')
  await day.fill(end)
  await expect(card.getByRole('status')).toHaveText('Выполнено · 5 стр.')

  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(pathname)
  })
  const summary = card.getByRole('region', { name: 'Сводка чтения', exact: true })
  const list = summary.getByRole('list', { name: 'Дни чтения', exact: true })
  const rows = list.getByRole('listitem')
  const toggle = summary.getByRole('button', { name: 'Только дни с чтением', exact: true })
  const details = summary.getByText('Чтение по дням', { exact: true })
  const missingDay = summary.getByRole('button', { name: `Открыть день чтения 24.${month}.1985`, exact: true })
  const emptyHint = summary.getByText('В этом периоде нет дней с чтением.', { exact: true })
  const total = summary.getByRole('status')
  const headline = summary.locator('.reading-period-totals')
  const readingDays = headline.getByText(/^Дни с чтением:/)
  const range = summary.locator('.habit-summary-range time')

  await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
  await details.click()
  await expect(rows).toHaveCount(7)
  await expect(list.getByText('Пропуск', { exact: true })).toHaveCount(1)
  await expect(list.getByText('Нет записи', { exact: true })).toHaveCount(5)
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  if (phone) await toggle.tap()
  else await toggle.press('Space')
  await expect(toggle).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(rows).toHaveCount(1)
  await expect(list.getByText('5 стр.', { exact: true })).toBeVisible()
  await expect(missingDay).toHaveCount(0)
  await expect(headline.getByRole('status')).toHaveText('Всего: 5 стр.')
  await expect(readingDays).toHaveText('Дни с чтением: 1')
  await expect(range.first()).toHaveAttribute('datetime', `1985-${month}-19`)
  await expect(range.first().locator('[aria-hidden="true"]')).toHaveText('19')
  await expect(range.first().locator('.sr-only')).toHaveText(`19.${month}.1985`)
  await expect(range.last()).toHaveText(`25.${month}.1985`)
  await expect(day).toHaveValue(end)

  await summary.getByRole('button', { name: '30 дней', exact: true }).click()
  await expect(total).toHaveText('Всего: 16 стр.')
  await expect(toggle).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(rows).toHaveCount(2)
  await expect(list.getByRole('button', { name: `Открыть день чтения ${firstLabel}`, exact: true })).toBeVisible()
  await expect(range).toHaveText([firstLabel, `25.${month}.1985`])
  await expect(readingDays).toHaveText('Дни с чтением: 2')
  await expect(summary.getByText('Пропуски: 1', { exact: true })).toBeVisible()
  await expect(summary.getByText('Дни без записи: 27', { exact: true })).toBeVisible()

  await summary.getByRole('button', { name: 'Итоги по книгам', exact: true }).click()
  const books = summary.getByLabel('Фильтр итогов по книге')
  const [bookId] = await books.selectOption({ label: second })
  const bookRows = summary.getByRole('list', { name: 'Страницы по книгам за период' }).getByRole('listitem')
  await expect(bookRows).toHaveText([`${second}: 5 стр.`])
  await toggle.click()
  await expect(rows).toHaveCount(30)
  await expect(books).toHaveValue(bookId)
  await expect(bookRows).toHaveText([`${second}: 5 стр.`])
  await expect(total).toHaveText('Всего: 16 стр.')
  await expect(readingDays).toHaveText('Дни с чтением: 2')
  await expect(day).toHaveValue(end)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await missingDay.click()
  await expect(day).toHaveValue(`1985-${month}-24`)
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  await day.fill(emptyEnd)
  await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
  await expect(total).toHaveText('Всего: 0 стр.')
  await expect(readingDays).toHaveText('Дни с чтением: 0')
  await details.click()
  await toggle.click()
  await expect(emptyHint).toBeVisible()
  await expect(list).toHaveCount(0)
  await toggle.click()
  await expect(emptyHint).toHaveCount(0)
  await expect(rows).toHaveCount(30)
  expect(writes).toEqual([])
})

test('sorts filtered catalogue titles in Cyrillic even without reading stats', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 700 })
  const statsUrl = '**/api/reading/book-stats'
  await page.route(statsUrl, route => route.fulfill({ status: 503, json: {} }))
  await openBooks(page)
  const suffix = randomUUID().slice(0, 8)
  const late = `Якорь ${suffix}`
  const equal = `Ель ${suffix}`
  const early = `блокнот ${suffix}`
  const excluded = `Альбом ${suffix}`
  const form = page.getByRole('region', { name: 'Новая книга' })
  const catalog = page.getByRole('region', { name: 'Мои книги' })
  const list = catalog.getByRole('list', { name: 'Список книг' })
  for (const [title, author, status] of [
    [late, 'Тестовый автор', 'want_to_read'],
    [equal, 'Первый автор', 'want_to_read'],
    [early, 'Тестовый автор', 'want_to_read'],
    [equal, 'Второй автор', 'want_to_read'],
    [excluded, 'Тестовый автор', 'finished'],
  ]) {
    await form.getByLabel('Название', { exact: true }).fill(title)
    await form.getByLabel('Автор', { exact: true }).fill(author)
    await form.getByLabel('Статус', { exact: true }).selectOption(status)
    await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await expect(list.getByRole('button', { name: `К записи чтения: ${title} · ${author}`, exact: true })).toBeVisible()
  }
  await expect(catalog.getByText('Не удалось загрузить статистику книг.', { exact: true })).toBeVisible()
  const date = page.getByLabel('День чтения по Москве', { exact: true })
  const selectedDay = info.project.name === 'phone' ? '1984-08-15' : '1984-11-15'
  await date.fill(selectedDay)
  const journal = bookPicker(page)
  const [bookId] = await journal.selectOption({ label: `${late} · Тестовый автор` })
  await pages(page).fill('18')
  const journalOptions = async () => journal.locator('option').allTextContents()
  const originalJournal = await journalOptions()
  const search = catalog.getByLabel('Поиск по названию или автору', { exact: true })
  const status = catalog.getByLabel('Фильтр по статусу', { exact: true })
  const order = catalog.getByLabel('Порядок книг', { exact: true })
  const cards = list.getByRole('listitem')
  const titles = cards.locator('strong')
  const cardAuthors = (title: string) => cards.filter({
    has: page.getByText(title, { exact: true }),
  }).locator(':scope > span:first-of-type')
  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(pathname)
  })

  await search.fill(suffix)
  await status.selectOption('want_to_read')
  await expect(cards).toHaveCount(4)
  const originalTitles = await titles.allTextContents()
  const originalTie = await cardAuthors(equal).allTextContents()
  expect(originalTie).toEqual(expect.arrayContaining(['Первый автор', 'Второй автор']))
  await order.selectOption({ label: 'По названию' })
  await expect(titles).toHaveText([early, equal, equal, late])
  await expect(cardAuthors(equal)).toHaveText(originalTie)
  await expect(search).toHaveValue(suffix)
  await expect(status).toHaveValue('want_to_read')
  await expect(catalog.getByText('Пока показан порядок каталога без статистики чтения.', { exact: true })).toHaveCount(0)
  expect(await journalOptions()).toEqual(originalJournal)
  await expect(journal).toHaveValue(bookId)
  await expect(pages(page)).toHaveValue('18')
  await expect(date).toHaveValue(selectedDay)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await order.selectOption('recent')
  await expect(titles).toHaveText(originalTitles)
  await expect(catalog.getByText('Пока показан порядок каталога без статистики чтения.', { exact: true })).toBeVisible()
  await order.selectOption('title')
  await page.unroute(statsUrl)
  await catalog.getByRole('button', { name: 'Повторить загрузку статистики', exact: true }).click()
  await expect(catalog.getByText('Нет записей чтения', { exact: true })).toHaveCount(4)
  await expect(titles).toHaveText([early, equal, equal, late])
  await expect(cardAuthors(equal)).toHaveText(originalTie)
  const recoveredJournal = await journalOptions()
  await order.selectOption('catalog')
  await expect(titles).toHaveText(originalTitles)
  expect(await journalOptions()).toEqual(recoveredJournal)
  await expect(journal).toHaveValue(bookId)
  await expect(date).toHaveValue(selectedDay)
  await expect(pages(page)).toHaveValue('18')
  expect(writes).toEqual([])
})

test('reverses the reading day list over New Year without changing its dates or totals', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  const year = phone ? 1987 : 1988
  const older = `${year - 1}-12-31`
  const newer = `${year}-01-01`
  const end = `${year}-01-03`
  const sevenDays = [...['28', '29', '30', '31'].map(day => `${year - 1}-12-${day}`),
    newer, `${year}-01-02`, end]
  await openBooks(page)
  const first = await newBook(page)
  const second = await newBook(page)
  const readingDay = page.getByLabel('День чтения по Москве', { exact: true })
  for (const [date, book, count] of [[older, first, '9'], [newer, second, '4']]) {
    await readingDay.fill(date)
    await bookPicker(page).selectOption({ label: book })
    await pages(page).fill(count)
    await save(page).click()
    await expect(totals(page).getByText(`${book}: ${count} стр.`, { exact: true })).toBeVisible()
  }
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  await day.fill(end)
  const summary = page.getByRole('region', { name: 'Сводка чтения', exact: true })
  const summaryToggle = summary.getByRole('button', { name: 'Сводка чтения', exact: true })
  const details = summary.getByText('Чтение по дням', { exact: true })
  const period = summary.getByRole('button', { name: '7 дней', exact: true })
  const total = summary.getByRole('status')
  const bookBreakdown = summary.getByRole('button', { name: 'Итоги по книгам', exact: true })
  const bookFilter = summary.getByLabel('Фильтр итогов по книге')
  const bookRows = summary.getByRole('list', { name: 'Страницы по книгам за период' }).getByRole('listitem')
  const listTimes = summary.getByRole('list', { name: 'Дни чтения', exact: true }).locator('time')
  const reverse = summary.getByRole('button', { name: 'Сначала последние дни', exact: true })
  const onlyReading = summary.getByRole('button', { name: 'Только дни с чтением', exact: true })
  const order = () => listTimes.evaluateAll(nodes => nodes.map(node => node.getAttribute('datetime')))

  await summaryToggle.click()
  await expect(total).toHaveText('Всего: 13 стр.')
  await bookBreakdown.click()
  const [bookId] = await bookFilter.selectOption({ label: second })
  await details.click()
  await expect(listTimes).toHaveCount(7)
  await expect.poll(order).toEqual(sevenDays)
  const readsAndWrites: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && (request.method() !== 'GET' || pathname === '/api/reading/summary')) {
      readsAndWrites.push(request.method() + ' ' + pathname)
    }
  })
  await expect(reverse).toHaveAttribute('aria-pressed', 'false')
  if (phone) await reverse.tap()
  else await reverse.press('Space')
  await expect(reverse).toHaveAttribute('aria-pressed', 'true')
  await expect(reverse).toBeFocused()
  await expect.poll(order).toEqual([...sevenDays].reverse())
  await onlyReading.click()
  await expect.poll(order).toEqual([newer, older])
  await reverse.click()
  await expect.poll(order).toEqual([older, newer])
  await onlyReading.click()
  await expect.poll(order).toEqual(sevenDays)
  await expect(summary.locator('.habit-summary-range time')).toHaveText([`28.12.${year - 1}`, `03.01.${year}`])
  await expect(summary.getByText('Дни с чтением: 2', { exact: true })).toBeVisible()
  await expect(summary.getByText('Дни без записи: 5', { exact: true })).toBeVisible()
  await expect(period).toHaveAttribute('aria-pressed', 'true')
  await expect(total).toHaveText('Всего: 13 стр.')
  await expect(bookFilter).toHaveValue(bookId)
  await expect(bookRows).toHaveText([`${second}: 4 стр.`])
  await expect(day).toHaveValue(end)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(readsAndWrites).toEqual([])

  await reverse.click()
  await summary.getByRole('button', { name: `Открыть день чтения 31.12.${year - 1}`, exact: true }).press('Enter')
  await expect(day).toHaveValue(older)
  await expect(summaryToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('region', { name: 'Чтение', exact: true }).getByRole('status')).toHaveText('Выполнено · 9 стр.')
  expect(readsAndWrites).toEqual([])
})

test('names the Moscow day and target of reading deletion across adjacent days', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await openBooks(page)
  const book = await newBook(page, 'Длинноеназвание'.repeat(7) + randomUUID())
  const month = info.project.name === 'phone' ? '08' : '07'
  const first = `1993-${month}-12`
  const second = `1993-${month}-13`
  const date = page.getByLabel('День чтения по Москве', { exact: true })
  const readEntries = async (value: string) => {
    const response = await page.request.get(`/api/reading?day=${value}`)
    expect(response.ok()).toBe(true)
    return (await response.json()).entries as Array<{ id: string; pages: number; created_at: string }>
  }
  for (const day of [first, second]) {
    await date.fill(day)
    await bookPicker(page).selectOption({ label: book })
    await pages(page).fill('5')
    await save(page).click()
    await expect(page.getByText('За день: 5 стр.', { exact: true })).toBeVisible()
  }
  const firstEntries = await readEntries(first)
  const secondEntries = await readEntries(second)
  expect(firstEntries).toHaveLength(1)
  expect(secondEntries).toHaveLength(1)
  expect(firstEntries[0].id).not.toBe(secondEntries[0].id)
  const writes: unknown[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/reading') && request.method() !== 'GET') writes.push(request.postDataJSON())
  })
  const group = page.getByRole('group', { name: 'Подтверждение удаления записи чтения', exact: true })
  const cancel = group.getByRole('button', { name: 'Отмена', exact: true })
  const moscowClock = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  const openConfirmation = async (day: string, createdAt: string) => {
    const summary = page.getByText('Отдельные записи (1)', { exact: true })
    await expect(summary).toBeVisible()
    if (!(await summary.evaluate(el => (el.parentElement as HTMLDetailsElement).open))) await summary.click()
    const remove = page.getByRole('button', { name: `Удалить запись чтения: ${book} (5 стр.)`, exact: true })
    await remove.focus()
    await page.keyboard.press('Enter')
    const visibleDay = day.split('-').reverse().join('.')
    const savedTime = moscowClock.format(new Date(createdAt))
    await expect(group.locator('time')).toHaveCount(2)
    await expect(group.locator(`time[datetime="${day}"]`)).toHaveText(visibleDay)
    await expect(group.locator(`time[datetime="${createdAt}"]`)).toHaveText(savedTime)
    await expect(group).toHaveAccessibleDescription(
      `День записи по Москве: ${visibleDay}. ${book}: 5 стр. · Сохранено в ${savedTime} МСК`,
    )
    await expect(cancel).toBeFocused()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    return remove
  }
  await date.fill(first)
  const remove = await openConfirmation(first, firstEntries[0].created_at)
  await page.keyboard.press('Enter')
  await expect(remove).toBeFocused()
  expect(writes).toEqual([])
  expect(await readEntries(first)).toEqual(firstEntries)
  expect(await readEntries(second)).toEqual(secondEntries)
  await date.fill(second)
  await openConfirmation(second, secondEntries[0].created_at)
  await page.keyboard.press('Tab')
  await expect(group.getByRole('button', { name: 'Да, удалить запись чтения', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  await expect(date).toHaveValue(second)
  expect(writes).toHaveLength(1)
  expect(await readEntries(second)).toEqual([])
  expect(await readEntries(first)).toEqual(firstEntries)
})

test('resets the period book filter after signing out and back in without rewriting reading', async ({ page }, info) => {
  const day = info.project.name === 'phone' ? '1943-09-15' : '1941-09-15'
  await openBooks(page)
  const first = await newBook(page)
  const second = await newBook(page)
  await page.getByLabel('День чтения по Москве', { exact: true }).fill(day)
  for (const [label, amount] of [[first, 13], [second, 8]] as const) {
    await bookPicker(page).selectOption({ label })
    await pages(page).fill(String(amount))
    await save(page).click()
    await expect(totals(page).getByText(`${label}: ${amount} стр.`, { exact: true })).toBeVisible()
  }
  const readingURL = `/api/reading?day=${day}`
  const readJournal = async () => {
    const response = await page.request.get(readingURL)
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const before = await readJournal()
  expect(before).toMatchObject({ day, total_pages: 21 })
  expect(before.entries).toHaveLength(2)

  const mutations: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      mutations.push(`${request.method()} ${pathname}`)
    }
  })
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  const summary = page.getByRole('region', { name: 'Сводка чтения', exact: true })
  const filter = summary.getByLabel('Фильтр итогов по книге')
  const rows = summary.getByRole('list', { name: 'Страницы по книгам за период' }).getByRole('listitem')
  const openSummary = async () => {
    await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
    await summary.getByRole('button', { name: 'Итоги по книгам', exact: true }).click()
  }
  const firstRow = `${first}: 13 стр.`
  const secondRow = `${second}: 8 стр.`
  const expectBothBooks = async () => {
    await expect(rows).toHaveCount(2)
    await expect(rows.getByText(firstRow, { exact: true })).toBeVisible()
    await expect(rows.getByText(secondRow, { exact: true })).toBeVisible()
    await expect(summary.getByText('Всего: 21 стр.', { exact: true })).toBeVisible()
    await expect(date).toHaveValue(day)
  }
  await expect(date).toHaveValue(day)
  await openSummary()
  await expectBothBooks()
  await filter.selectOption({ label: first })
  await expect(rows).toHaveText([firstRow])
  await expect(summary.getByText('Всего: 21 стр.', { exact: true })).toBeVisible()

  // Keep the running app alive so a full reload cannot mask a stale filter.
  const documentTimeOrigin = await page.evaluate(() => performance.timeOrigin)
  await page.getByRole('button', { name: 'Выйти', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Вход в дневник', exact: true })).toBeVisible()
  await expect(summary).toHaveCount(0)
  expect((await page.request.get(readingURL)).status()).toBe(401)
  await signIn(page)
  await expect(date).toBeVisible()
  await date.fill(day)
  await openSummary()
  await expect(filter).toHaveValue('')
  await expectBothBooks()
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTimeOrigin)
  expect(await readJournal()).toEqual(before)
  expect(mutations).toEqual(['POST /api/auth/logout', 'POST /api/auth/login'])
})
