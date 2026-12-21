import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('opens recent reading by book ID on demand without changing the diary draft', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const requests: string[] = []
  let firstBook = ''
  let firstAttempts = 0
  let releaseFirst: () => void = () => {}
  const firstResponse = new Promise<void>(resolve => { releaseFirst = resolve })
  await page.route(/\/api\/reading\/books\/[^/]+\/recent$/, async route => {
    const path = new URL(route.request().url()).pathname
    const book = path.split('/').at(-2) ?? ''
    requests.push(book)
    if (book === firstBook) {
      firstAttempts++
      if (firstAttempts === 1) {
        await firstResponse
        return route.fulfill({ status: 503 })
      }
      const response = await route.fetch()
      expect(response.ok()).toBe(true)
      // The service's limit/has_more contract is covered by the API test.
      return route.fulfill({ response, json: { ...await response.json(), has_more: true } })
    }
    return route.continue()
  })

  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const catalog = page.getByRole('region', { name: 'Мои книги', exact: true })
  await expect(catalog).toBeVisible()

  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = { Origin: new URL(page.url()).origin, 'X-CSRF-Token': (await csrf.json()).csrf_token }
  const title = `Один заголовок ${randomUUID().slice(0, 8)}`
  const authors = ['Автор Север', 'Автор Юг']
  async function create(author: string) {
    const response = await page.request.post('/api/books', {
      headers, data: { operation_id: randomUUID(), title, author, status: 'reading' },
    })
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  firstBook = await create(authors[0])
  const secondBook = await create(authors[1])
  const day = info.project.name === 'phone' ? '1931-08-06' : '1931-08-05'
  const oldDay = info.project.name === 'phone' ? '1931-07-30' : '1931-07-29'
  for (const [savedDay, pages] of [[day, 8], [oldDay, 5]] as const) {
    const write = await page.request.post('/api/reading', {
      headers, data: { operation_id: randomUUID(), book_id: firstBook, day: savedDay, pages },
    })
    expect(write.ok()).toBe(true)
  }
  const getDay = async () => {
    const response = await page.request.get(`/api/reading?day=${day}`)
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const baseline = await getDay()
  await page.reload()
  const journal = page.getByRole('region', { name: 'Записать чтение', exact: true })
  const picker = journal.getByLabel('Книга', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц')
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const label = (author: string) => `Последние записи чтения: ${title} · ${author}`
  const opener = (author: string) => catalog.getByRole('button', { name: label(author), exact: true })
  const panel = (author: string) => catalog.getByRole('region', { name: label(author), exact: true })
  await expect(opener(authors[0])).toBeVisible()
  await date.fill(day)
  await expect(journal.getByText('За день: 8 стр.', { exact: true })).toBeVisible()
  await picker.selectOption(secondBook)
  await pages.fill('3')
  expect(requests).toEqual([])

  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(request.method())
  })
  const first = panel(authors[0])
  try {
    await opener(authors[0]).click()
    await expect(first.getByRole('status')).toHaveText('Загружаем записи чтения…')
  } finally {
    releaseFirst()
  }
  await expect(first.getByRole('status')).toHaveText('Не удалось загрузить записи чтения.')
  await first.getByRole('button', { name: 'Повторить загрузку записей', exact: true }).click()
  await expect(first.getByText('Показана только последняя часть истории.', { exact: true })).toBeVisible()
  const rows = first.getByRole('list', { name: 'Последние записи', exact: true }).getByRole('listitem')
  await expect(rows).toHaveText([`${day.split('-').reverse().join('.')} · 8 стр.`, `${oldDay.split('-').reverse().join('.')} · 5 стр.`])
  await expect(first.locator('time')).toHaveCount(2)
  expect(await first.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await first.getByRole('button', { name: 'Закрыть записи', exact: true }).click()
  await expect(first).toHaveCount(0)
  await expect(opener(authors[0])).toBeFocused()

  await opener(authors[1]).click()
  const second = panel(authors[1])
  await expect(second.getByRole('status')).toHaveText('У этой книги пока нет записей чтения.')
  await expect(second.getByRole('list')).toHaveCount(0)
  await second.getByRole('button', { name: 'Закрыть записи', exact: true }).click()
  await expect(opener(authors[1])).toBeFocused()
  await expect(date).toHaveValue(day)
  await expect(picker).toHaveValue(secondBook)
  await expect(pages).toHaveValue('3')
  expect(requests).toEqual([firstBook, firstBook, secondBook])
  expect(writes).toEqual([])
  expect(await getDay()).toEqual(baseline)
})
