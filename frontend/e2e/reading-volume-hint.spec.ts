import { expect, test } from '@playwright/test'

test('warns before crossing book volume without blocking a reread or changing book status', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  await expect(journal).toBeVisible()
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token':
    (await (await page.request.get('/api/auth/csrf')).json()).csrf_token }
  const create = async (path: string, data: object) => {
    const response = await page.request.post(path, { headers, data: { operation_id: crypto.randomUUID(), ...data } })
    expect(response.ok(), `${path}: ${response.status()} ${await response.text()}`).toBe(true)
    return (await response.json()).result_id as string
  }
  const suffix = crypto.randomUUID().slice(0, 8)
  const book = await create('/api/books', { title: `Книга ${suffix}`, author: 'Анна', total_pages: 100, status: 'reading' })
  const unknown = await create('/api/books', { title: `Книга ${suffix}`, author: 'Борис', total_pages: null, status: 'want_to_read' })
  await create('/api/reading', { book_id: book, day: '1977-04-04', pages: 90 })
  await page.reload()
  const day = journal.getByLabel('День чтения по Москве', { exact: true })
  const selectedDay = test.info().project.name === 'phone' ? '1977-04-06' : '1977-04-05'
  await day.fill(selectedDay)
  const picker = journal.getByLabel('Книга', { exact: true })
  const input = journal.getByLabel('Прочитано страниц')
  const submit = journal.getByRole('button', { name: 'Записать страницы', exact: true })
  const hint = journal.getByText('Объём книги: 100 стр.', { exact: true })
  const warning = journal.getByText(/С этой записью суммарно/)
  const singleWarning = journal.getByText(/В этой записи больше страниц/)
  const catalog = page.getByRole('region', { name: 'Мои книги' })
  const card = catalog.getByRole('listitem').filter({ has: page.getByText(`Книга ${suffix}`, { exact: true }) }).filter({ hasText: 'Анна' })
  await expect(card.getByText('По объёму книги: 90 из 100 стр. (90%)', { exact: true })).toBeVisible()
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/(books|reading)(\/|$)/.test(path) && request.method() !== 'GET') writes.push(path)
  })
  await picker.selectOption(book)
  await expect(hint).toBeVisible()
  await expect(input).toHaveAccessibleDescription('Объём книги: 100 стр.')
  await input.fill('10')
  await expect(warning).toHaveCount(0)
  await input.fill('11')
  await expect(warning).toBeVisible()
  await picker.selectOption(unknown)
  await expect(hint).toHaveCount(0)
  await expect(warning).toHaveCount(0)
  await expect(input).toHaveValue('11')
  await picker.selectOption(book)
  await input.fill('101')
  await expect(singleWarning).toBeVisible()
  await input.fill('11')
  await expect(warning).toBeVisible()
  expect(writes).toEqual([])
  await submit.click()
  await expect(card.getByText('По объёму книги: 101 из 100 стр. · Больше объёма книги', { exact: true })).toBeVisible()
  await expect(warning).toHaveCount(0)
  await expect(input).toHaveValue('')
  await expect(day).toHaveValue(selectedDay)
  const bookRows = await (await page.request.get('/api/books')).json() as Array<{id:string; status:string}>
  expect(bookRows.find(row => row.id === book)?.status).toBe('reading')
  expect(writes).toEqual(['/api/reading'])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
