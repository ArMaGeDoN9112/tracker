import { randomUUID } from 'node:crypto'
import { expect, test, type Locator, type Page } from '@playwright/test'

async function login(page: Page) {
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
}

const link = (page: Page) => page.getByRole('link', { name: 'Книги', exact: true })
const title = (page: Page) => page.getByLabel('Название', { exact: true })
const catalog = (page: Page) => page.getByRole('region', { name: 'Мои книги' })

test('adds book cards from the trackers navigation and opens them again after reload', async ({ page }) => {
  let earlyReads = 0
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/books' && request.method() === 'GET') earlyReads++
  })
  await page.goto('/')
  await login(page)
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  expect(earlyReads).toBe(0)
  await link(page).click()
  await expect(page.getByRole('heading', { name: 'Книги', exact: true, level: 1 })).toBeVisible()
  await expect(link(page)).toHaveAttribute('aria-current', 'page')
  const known = `Новая книга ${randomUUID()}`
  const finished = `Прочитанная книга ${randomUUID()}`
  const author = page.getByLabel('Автор', { exact: true })
  const status = page.getByLabel('Статус', { exact: true })
  const pages = page.getByLabel('Страниц в книге (необязательно)')
  const add = page.getByRole('button', { name: 'Добавить книгу', exact: true })
  await title(page).fill(known)
  await author.fill('Тестовый автор')
  await status.selectOption('reading')
  await pages.fill('0')
  await add.click()
  await expect(page.getByText('Введите целое число страниц', { exact: false })).toBeVisible()
  await pages.fill('248')
  await add.click()
  const reading = catalog(page).getByRole('listitem').filter({ hasText: known })
  await expect(reading.getByText('Читаю · 248 стр.')).toBeVisible()
  await expect(reading.getByText('Тестовый автор', { exact: true })).toBeVisible()

  await title(page).fill(finished)
  await author.fill('Автор без номера страницы')
  await status.selectOption('finished')
  await expect(pages).toHaveValue('')
  await add.click()
  await expect(catalog(page).getByRole('listitem').filter({ hasText: finished })
    .getByText('Прочитана', { exact: true })).toBeVisible()
  await page.reload()
  await expect(catalog(page).getByText(finished, { exact: true })).toBeVisible()
  await expect(reading).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('loads a private direct link and retries unconfirmed creation without duplicates', async ({ page }) => {
  const name = `Повтор книги ${randomUUID()}`
  const attempts: string[] = []
  let firstRead = true
  await page.route('**/api/books', async route => {
    if (route.request().method() === 'GET') {
      if (!firstRead) return route.continue()
      firstRead = false
      return route.abort('failed')
    }
    attempts.push(route.request().postData() ?? '')
    if (attempts.length === 1) {
      const response = await route.fetch()
      expect(response.status()).toBe(200)
      return route.abort('failed')
    }
    return route.continue()
  })
  await page.goto('/?section=books')
  await expect(title(page)).toHaveCount(0)
  await login(page)
  await expect(page.getByText('Не удалось загрузить список книг.')).toBeVisible()
  await page.getByRole('button', { name: 'Повторить загрузку книг' }).click()
  await expect(catalog(page).getByRole('alert')).toHaveCount(0)
  await title(page).fill(name)
  await page.getByLabel('Автор', { exact: true }).fill('Тестовый автор')
  await page.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
  await expect(page.getByText('Не удалось подтвердить сохранение.', { exact: false })).toBeVisible()
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  await link(page).click()
  await expect(title(page)).toBeDisabled()
  await page.getByRole('button', { name: 'Повторить сохранение книги' }).click()
  await expect(page.getByText('Книга добавлена.', { exact: true })).toBeVisible()
  await expect(catalog(page).getByText(name, { exact: true })).toHaveCount(1)
  expect(attempts).toEqual([attempts[0], attempts[0]])
})

test('discards a draft, then retries a saved book edit without changing recorded pages', async ({ page }) => {
  await page.goto('/?section=books')
  await login(page)
  const name = `Карточка ${randomUUID().slice(0, 8)}`
  const changed = `${name} (исправлено)`
  await title(page).fill(name)
  await page.getByLabel('Автор', { exact: true }).fill('Старое имя')
  await page.getByLabel('Статус', { exact: true }).selectOption('reading')
  await page.getByLabel('Страниц в книге (необязательно)').fill('200')
  await page.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
  const card = catalog(page).getByRole('listitem').filter({ hasText: name })
  await expect(card).toBeVisible()

  const recorded = await page.evaluate(async title => {
    const { csrf_token } = await (await fetch('/api/auth/csrf')).json()
    const { day } = await (await fetch('/api/reading')).json()
    const books: { id: string; title: string }[] = await (await fetch('/api/books')).json()
    const book = books.find(book => book.title === title)
    if (!book) return 404
    const response = await fetch('/api/reading', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf_token },
      body: JSON.stringify({ operation_id: crypto.randomUUID(), book_id: book.id, day, pages: 9 }),
    })
    return response.status
  }, name)
  expect(recorded).toBe(200)

  const attempts: unknown[] = []
  await page.route(/\/api\/books\/[^/]+\/metadata$/, async route => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length === 1) {
      expect((await route.fetch()).status()).toBe(200)
      return route.abort('failed')
    }
    return route.continue()
  })
  const edit = card.getByRole('button', { name: `Изменить карточку: ${name}` })
  await edit.click()
  await expect(card.getByLabel('Название книги')).toHaveValue(name)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await card.getByLabel('Название книги').fill('Отменённый черновик')
  await card.getByLabel('Автор книги').fill('Не сохранять')
  await card.getByLabel('Страниц в книге (необязательно)').fill('10')
  await card.getByRole('button', { name: 'Отмена', exact: true }).click()
  await expect(card.getByLabel('Название книги')).toHaveCount(0)
  await expect(card.getByText('Старое имя', { exact: true })).toBeVisible()
  expect(attempts).toHaveLength(0)
  await edit.click()
  await expect(card.getByLabel('Название книги')).toHaveValue(name)
  await expect(card.getByLabel('Автор книги')).toHaveValue('Старое имя')
  await expect(card.getByLabel('Страниц в книге (необязательно)')).toHaveValue('200')
  await card.getByLabel('Название книги').fill(changed)
  await card.getByLabel('Автор книги').fill('Новое имя')
  await card.getByLabel('Страниц в книге (необязательно)').fill('0')
  await card.getByRole('button', { name: 'Сохранить карточку' }).click()
  await expect(catalog(page).getByRole('alert')).toContainText('Введите целое число страниц')
  expect(attempts).toHaveLength(0)
  await card.getByLabel('Страниц в книге (необязательно)').fill('')
  await card.getByRole('button', { name: 'Сохранить карточку' }).click()
  const retry = card.getByRole('button', { name: 'Повторить правку книги' })
  await expect(retry).toBeVisible()
  await expect(card.getByLabel('Название книги')).toBeDisabled()
  await retry.click()
  await expect(catalog(page).getByText('Карточка книги сохранена.', { exact: true })).toBeVisible()
  expect(attempts).toEqual([attempts[0], attempts[0]])
  await page.reload()
  const updated = catalog(page).getByRole('listitem').filter({ hasText: changed })
  await expect(updated.getByText('Новое имя')).toBeVisible()
  await expect(updated.getByText('Читаю', { exact: true })).toBeVisible()
  expect(await page.evaluate(async title => {
    const books: { id: string; title: string }[] = await (await fetch('/api/books')).json()
    const log: { totals: { book_id: string; pages: number }[] } = await (await fetch('/api/reading')).json()
    return log.totals.find(t => t.book_id === books.find(b => b.title === title)?.id)?.pages
  }, changed)).toBe(9)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('filters the catalog by all four statuses without filtering the reading picker', async ({ page }) => {
  await page.goto('/?section=books')
  await login(page)
  const filter = catalog(page).getByLabel('Фильтр по статусу', { exact: true })
  const titles = { reading: `Сейчас ${randomUUID()}`, paused: `Отложена ${randomUUID()}` }
  const filters = ['all', 'want_to_read', 'reading', 'finished', 'paused']
  const add = page.getByRole('button', { name: 'Добавить книгу', exact: true })
  for (const [status, name] of Object.entries(titles)) {
    await title(page).fill(name)
    await page.getByLabel('Автор', { exact: true }).fill('Тестовый автор')
    await page.getByLabel('Статус', { exact: true }).selectOption(status)
    await add.click()
    await expect(catalog(page).getByText(name, { exact: true })).toBeVisible()
  }
  expect(await filter.locator('option').evaluateAll(nodes => nodes.map(node => (node as HTMLOptionElement).value)))
    .toEqual([...filters, 'unfinished'])
  const reading = catalog(page).getByRole('listitem').filter({ hasText: titles.reading })
  const paused = catalog(page).getByRole('listitem').filter({ hasText: titles.paused })
  await expect(filter).toHaveValue('all')
  let extraReads = 0
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/books' && request.method() === 'GET') extraReads++
  })
  for (const status of filters.slice(1)) {
    await filter.selectOption(status)
    await expect(reading).toHaveCount(status === 'reading' ? 1 : 0)
    await expect(paused).toHaveCount(status === 'paused' ? 1 : 0)
  }
  expect(extraReads).toBe(0)
  await page.getByLabel('Книга', { exact: true }).selectOption({ label: `${titles.reading} · Тестовый автор` })
  await page.getByLabel('Прочитано страниц').fill('5')
  await page.getByRole('button', { name: 'Записать страницы', exact: true }).click()
  await expect(page.getByRole('list', { name: 'Страницы по книгам' })
    .getByText(`${titles.reading} · Тестовый автор: 5 стр.`, { exact: true })).toBeVisible()
  await paused.getByRole('button', { name: `Изменить статус: ${titles.paused}`, exact: true }).click()
  await expect(filter).toBeDisabled()
  await paused.getByLabel('Новый статус').selectOption('reading')
  await paused.getByRole('button', { name: 'Сохранить статус', exact: true }).click()
  await expect(catalog(page).getByText('Статус книги сохранён.', { exact: true })).toBeVisible()
  await expect(paused).toHaveCount(0)
  await filter.selectOption('reading')
  await expect(paused).toBeVisible()
  await filter.selectOption('all')
  await expect(reading).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('distinguishes an empty filter result from an empty catalog', async ({ page }) => {
  let exposeBook = false
  await page.route('**/api/books', route => route.fulfill({ json: exposeBook ? [{
    id: 'synthetic-id', title: 'Только одна книга', author: 'Тестовый автор',
    status: 'reading', revision: 1, total_pages: null,
  }] : [] }))
  await page.goto('/?section=books')
  await login(page)
  const view = catalog(page)
  const filter = view.getByLabel('Фильтр по статусу', { exact: true })
  await expect(view.getByText('Список пока пуст. Добавьте первую книгу.')).toBeVisible()
  await expect(filter).toHaveCount(0)
  exposeBook = true
  await page.reload()
  await expect(view.getByText('Только одна книга', { exact: true })).toBeVisible()
  await filter.selectOption('paused')
  await expect(view.getByText('Нет книг с таким статусом.', { exact: true })).toBeVisible()
  await expect(view.getByText('Только одна книга', { exact: true })).toHaveCount(0)
  await filter.selectOption('all')
  await expect(view.getByText('Только одна книга', { exact: true })).toBeVisible()
  await expect(view.getByText('Нет книг с таким статусом.', { exact: true })).toHaveCount(0)
})

test('searches titles and authors in Cyrillic and combines search with the catalog status', async ({ page }) => {
  await page.goto('/?section=books')
  await login(page)
  const unique = randomUUID().slice(0, 8)
  const forest = `Зелёный лес ${unique}`
  const river = `Широкая река ${unique}`
  const author = `Семён Берёзкин ${unique}`
  const view = catalog(page)
  const search = view.getByRole('searchbox', { name: 'Поиск по названию или автору' })
  const filter = view.getByLabel('Фильтр по статусу')
  const add = page.getByRole('button', { name: 'Добавить книгу', exact: true })
  for (const [name, status] of [[forest, 'reading'], [river, 'paused']]) {
    await title(page).fill(name)
    await page.getByLabel('Автор', { exact: true }).fill(author)
    await page.getByLabel('Статус', { exact: true }).selectOption(status)
    await add.click()
    await expect(view.getByText(name, { exact: true })).toBeVisible()
  }
  let bookRequests = 0
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/books') bookRequests++
  })
  await search.fill(`  ЗЕЛЁНЫЙ ЛЕС ${unique.toUpperCase()}  `)
  await expect(view.getByText(forest, { exact: true })).toBeVisible()
  await expect(view.getByText(river, { exact: true })).toHaveCount(0)
  await search.fill(`БЕРЁЗКИН ${unique.toUpperCase()}`)
  await expect(view.getByText(forest, { exact: true })).toBeVisible()
  await expect(view.getByText(river, { exact: true })).toBeVisible()
  await filter.selectOption('paused')
  await expect(view.getByText(forest, { exact: true })).toHaveCount(0)
  await expect(view.getByText(river, { exact: true })).toBeVisible()
  await search.fill(`ЗЕЛЁНЫЙ ЛЕС ${unique}`)
  await expect(view.getByText('По запросу есть книги, но не с выбранным статусом.', { exact: true })).toBeVisible()
  await expect(view.getByRole('list', { name: 'Список книг' })).toHaveCount(0)
  await page.getByLabel('Книга', { exact: true }).selectOption({ label: `${forest} · ${author}` })
  await view.getByRole('button', { name: 'Очистить поиск', exact: true }).click()
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(filter).toHaveValue('paused')
  await expect(view.getByText(river, { exact: true })).toBeVisible()
  await filter.selectOption('all')
  await expect(view.getByText(forest, { exact: true })).toBeVisible()
  expect(bookRequests).toBe(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('explains which catalog filter hides books and resets each filter independently', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await page.route('**/api/books', route => route.fulfill({ json: [
    { id: 'forest', title: 'Лесной маршрут', author: 'Автор леса', status: 'reading', revision: 1, total_pages: null },
    { id: 'river', title: 'Речное путешествие', author: 'Автор реки', status: 'paused', revision: 1, total_pages: null },
  ] }))
  await page.goto('/?section=books')
  await login(page)
  const view = catalog(page)
  const search = view.getByRole('searchbox', { name: 'Поиск по названию или автору' })
  const filter = view.getByLabel('Фильтр по статусу', { exact: true })
  const clearSearch = view.getByRole('button', { name: 'Очистить поиск', exact: true })
  const clearStatus = view.getByRole('button', { name: 'Сбросить фильтр по статусу', exact: true })
  const clearBoth = view.getByRole('button', { name: 'Сбросить фильтры', exact: true })
  const count = view.getByRole('status').getByText(/^Показано книг:/)
  const day = page.getByLabel('День чтения по Москве')
  const pages = page.getByLabel('Прочитано страниц')
  const bookPicker = page.getByLabel('Книга', { exact: true })
  await day.fill('1972-11-18')
  await bookPicker.selectOption('river')
  await pages.fill('18')
  await expect(count).toHaveCount(0)
  const requests: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname === '/api/books' || (pathname.startsWith('/api/') && request.method() !== 'GET')) requests.push(pathname)
  })

  await filter.selectOption('paused')
  await expect(count).toHaveText('Показано книг: 1 из 2.')
  await search.fill('путешествие')
  await expect(count).toHaveText('Показано книг: 1 из 2.')
  await clearStatus.click()
  await expect(count).toHaveText('Показано книг: 1 из 2.')
  await search.fill('  ')
  await expect(count).toHaveCount(0)

  await search.fill('неизвестное название')
  await expect(count).toHaveText('Показано книг: 0 из 2.')
  await expect(view.getByText('По этому запросу книг не найдено.', { exact: true })).toBeVisible()
  await expect(clearStatus).toHaveCount(0)
  await filter.selectOption('finished')
  await expect(view.getByText('По запросу ничего не найдено, и книг с выбранным статусом нет.', { exact: true })).toBeVisible()
  await clearSearch.click()
  await expect(search).toBeFocused()
  await expect(filter).toHaveValue('finished')
  await expect(view.getByText('Нет книг с таким статусом.', { exact: true })).toBeVisible()
  await clearStatus.click()
  await expect(filter).toBeFocused()
  await expect(filter).toHaveValue('all')

  await search.fill('маршрут')
  await filter.selectOption('paused')
  await expect(view.getByText('По запросу есть книги, но не с выбранным статусом.', { exact: true })).toBeVisible()
  await expect(count).toHaveText('Показано книг: 0 из 2.')
  await clearStatus.click()
  await expect(filter).toBeFocused()
  await expect(search).toHaveValue('маршрут')
  await expect(view.getByText('Лесной маршрут', { exact: true })).toBeVisible()
  await expect(view.getByText('Речное путешествие', { exact: true })).toHaveCount(0)
  await expect(clearBoth).toHaveCount(0)
  const sort = view.getByLabel('Порядок книг')
  await sort.selectOption('recent')
  await filter.selectOption('paused')
  await expect(view.getByRole('list', { name: 'Список книг' })).toHaveCount(0)
  if (info.project.name === 'phone') await clearBoth.tap()
  else await clearBoth.press('Enter')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(filter).toHaveValue('all')
  await expect(clearBoth).toHaveCount(0)
  await expect(view.getByRole('list', { name: 'Список книг' }).getByRole('listitem')).toHaveCount(2)
  await expect(sort).toHaveValue('recent')
  await expect(count).toHaveCount(0)
  await expect(day).toHaveValue('1972-11-18')
  await expect(bookPicker).toHaveValue('river')
  await expect(pages).toHaveValue('18')
  expect(requests).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('sorts the catalogue by reading days without changing recently read journal books or draft', async ({ page }) => {
  const author = 'Автор порядка'
  const books = [
    { id: 'tie-a', title: 'Порядок: первая на общей дате', status: 'reading' },
    { id: 'unread', title: 'Порядок: без чтения', status: 'finished' },
    { id: 'newest', title: 'Порядок: последняя дата', status: 'reading' },
    { id: 'older', title: 'Порядок: давняя дата', status: 'paused' },
    { id: 'tie-b', title: 'Порядок: вторая на общей дате', status: 'paused' },
  ].map(book => ({ ...book, author, total_pages: null, created_at: '2026-01-03T00:00:00.000Z', revision: 1 }))
  await page.route('**/api/books', route => route.fulfill({ json: books }))
  let attempts = 0
  await page.route('**/api/reading/book-stats', async route => {
    if (++attempts === 1) return route.fulfill({ status: 503, json: {} })
    return route.fulfill({ json: [
      { book_id: 'older', pages: 6, last_read_day: '2026-03-03', reading_days: 1 },
      { book_id: 'tie-b', pages: 9, last_read_day: '2026-05-04', reading_days: 3, reading_entries: 4 },
      { book_id: 'newest', pages: 2, last_read_day: '2026-06-01' },
      { book_id: 'tie-a', pages: 11, last_read_day: '2026-05-04', reading_days: 3, reading_entries: 3 },
    ] })
  })

  await page.goto('/?section=books')
  await login(page)
  const view = catalog(page)
  const titles = view.getByRole('list', { name: 'Список книг' }).locator('li > strong')
  const sorter = view.getByLabel('Порядок книг')
  const picker = page.getByLabel('Книга', { exact: true })
  const original = books.map(book => book.title)
  const readingFirst = [books[2].title, books[0].title, books[4].title, books[3].title, books[1].title]
  await expect(titles).toHaveText(original)
  await expect(view.getByRole('alert')).toHaveText('Не удалось загрузить статистику книг.')
  await expect(view.getByRole('button', { name: 'Открыть день чтения' })).toHaveCount(0)
  const options = picker.locator('option[value]:not([value=""])')
  const labels = (titles: string[]) => titles.map(title => `${title} · ${author}`)
  const recent = picker.locator('optgroup[label="Недавно читали"] option')
  const pinned = picker.locator('optgroup[label="Выбрана, но не совпадает с поиском"] option')
  const search = page.getByRole('searchbox', { name: 'Поиск книги для записи по названию или автору' })
  const day = page.getByLabel('День чтения по Москве', { exact: true })
  const writes: string[] = []
  await day.fill('1939-03-01')
  await expect(search).toBeEnabled()
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(request.method())
  })
  const ids = (locator: Locator) => locator.evaluateAll(elements =>
    elements.map(element => (element as HTMLOptionElement).value))
  await expect(options).toHaveText(labels(original))
  await expect(recent).toHaveCount(0)
  await expect(picker).toHaveValue('')
  await picker.selectOption('unread')
  const pages = page.getByLabel('Прочитано страниц', { exact: true })
  await pages.fill('3')

  await sorter.selectOption('days')
  await expect(titles).toHaveText(original)
  await expect(view.getByText('Пока показан порядок каталога без статистики чтения.')).toBeVisible()
  await view.getByRole('button', { name: 'Повторить загрузку статистики' }).click()
  const daysFirst = [books[0].title, books[4].title, books[3].title, books[1].title, books[2].title]
  await expect(titles).toHaveText(daysFirst)
  await expect(sorter).toHaveValue('days')
  await expect(options).toHaveText(labels(readingFirst))
  const filter = view.getByLabel('Фильтр по статусу')
  await filter.selectOption('paused')
  await expect(titles).toHaveText(daysFirst.slice(1, 3))
  await view.getByRole('searchbox').fill('давняя')
  await expect(titles).toHaveText([books[3].title])
  await expect(options).toHaveText(labels(readingFirst))
  await view.getByRole('button', { name: 'Очистить поиск', exact: true }).click()
  await filter.selectOption('all')
  await expect(titles).toHaveText(daysFirst)
  await sorter.selectOption('recent')
  await expect(titles).toHaveText(readingFirst)
  const legacyCard = view.getByRole('listitem').filter({ hasText: books[2].title })
  await expect(legacyCard.getByText(/^Записано: 2 стр\./)).toBeVisible()
  await expect(legacyCard.getByText(/^Дней с чтением:/)).toHaveCount(0)
  await expect(legacyCard.getByText(/^Первое чтение:/)).toHaveCount(0)
  await expect(legacyCard.getByText(/^Записей чтения:/)).toHaveCount(0)
  const daysOnlyCard = view.getByRole('listitem').filter({ hasText: books[3].title })
  await expect(daysOnlyCard.getByText('Дней с чтением: 1', { exact: true })).toBeVisible()
  await expect(daysOnlyCard.getByText(/^Записей чтения:/)).toHaveCount(0)
  await expect(sorter).toHaveValue('recent')
  await expect(picker).toHaveValue('unread')
  await expect(options).toHaveText(labels(readingFirst))
  expect(await ids(recent)).toEqual(['newest', 'tie-a', 'tie-b'])
  expect(await ids(options)).toEqual(['newest', 'tie-a', 'tie-b', 'older', 'unread'])
  await expect(pages).toHaveValue('3')

  await search.fill('дата')
  await expect(recent).toHaveText(labels([books[2].title, books[3].title]))
  expect(await ids(options)).toEqual(['unread', 'newest', 'older'])
  await expect(pinned).toHaveAttribute('value', 'unread')
  await search.fill('давняя')
  await expect(options).toHaveText(labels([books[1].title, books[3].title]))
  await expect(recent).toHaveCount(0)
  await search.fill('нет такой книги')
  await expect(options).toHaveText(labels([books[1].title]))
  await expect(recent).toHaveCount(0)
  await expect(picker).toHaveValue('unread')
  await page.getByRole('button', { name: 'Очистить поиск книги для записи', exact: true }).click()
  await expect(options).toHaveText(labels(readingFirst))
  expect(await ids(recent)).toEqual(['newest', 'tie-a', 'tie-b'])

  await filter.selectOption('reading')
  await expect(titles).toHaveText(readingFirst.slice(0, 2))
  await view.getByRole('searchbox').fill('общей')
  await expect(titles).toHaveText([books[0].title])
  await expect(options).toHaveText(labels(readingFirst))
  await view.getByRole('button', { name: 'Очистить поиск', exact: true }).click()
  await filter.selectOption('all')
  await expect(titles).toHaveText(readingFirst)
  await sorter.selectOption('catalog')
  await expect(titles).toHaveText(original)
  await expect(options).toHaveText(labels(readingFirst))
  await expect(pages).toHaveValue('3')
  await expect(picker).toHaveValue('unread')
  await expect(day).toHaveValue('1939-03-01')
  expect(writes).toEqual([])
})

test('keeps long book card actions usable at 320px with touch and keyboard', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await login(page)

  const marker = randomUUID().slice(0, 8)
  const name = 'Ж'.repeat(192) + marker
  const author = 'Ш'.repeat(192) + marker
  const renamed = 'Щ'.repeat(192) + marker
  await title(page).fill(name)
  await page.getByLabel('Автор', { exact: true }).fill(author)
  await page.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
  const cards = catalog(page).getByRole('list', { name: 'Список книг' })
  const card = (name: string) => cards.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  const action = (name: string, label: string) => card(name).getByRole('button', { name: label, exact: true })
  async function checkActions(name: string) {
    await expect(card(name).getByText(author, { exact: true })).toBeVisible()
    for (const label of [`К записи чтения: ${name} · ${author}`, `Изменить статус: ${name}`, `Изменить карточку: ${name}`]) {
      const button = action(name, label)
      await expect(button).toBeEnabled()
      expect(await button.evaluate(element => {
        const card = element.closest('li')!.getBoundingClientRect()
        const box = element.getBoundingClientRect()
        return box.width > 0 && box.height >= 44 && box.left >= Math.max(0, card.left) - 1
          && box.right <= Math.min(document.documentElement.clientWidth, card.right) + 1
          && box.top >= card.top && box.bottom <= card.bottom
      })).toBe(true)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  }
  async function activate(control: Locator) {
    if (info.project.name === 'phone') await control.tap()
    else {
      await control.focus()
      await expect(control).toBeFocused()
      await control.press('Enter')
    }
  }

  await checkActions(name)
  await activate(action(name, `К записи чтения: ${name} · ${author}`))
  await expect(page.getByLabel('Книга', { exact: true }).locator('option:checked')).toHaveText(`${name} · ${author}`)
  await expect(page.getByLabel('Прочитано страниц', { exact: true })).toBeFocused()

  await activate(action(name, `Изменить статус: ${name}`))
  await card(name).getByLabel('Новый статус', { exact: true }).selectOption('reading')
  await activate(action(name, 'Сохранить статус'))
  await expect(card(name).getByText('Читаю', { exact: true })).toBeVisible()

  await activate(action(name, `Изменить карточку: ${name}`))
  await expect(card(name).getByLabel('Автор книги', { exact: true })).toHaveValue(author)
  await card(name).getByLabel('Название книги', { exact: true }).fill(renamed)
  await activate(action(name, 'Сохранить карточку'))
  await checkActions(renamed)
  await expect(card(renamed).getByText('Читаю', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Книга', { exact: true }).locator('option:checked')).toHaveText(`${renamed} · ${author}`)
})

test('opens the exact last reading day without overwriting a draft or moving an unconfirmed write', async ({ page }, info) => {
  const title = 'Одинаковое название'
  const books = [
    { id: 'one', author: 'Первый автор' },
    { id: 'two', author: 'Второй автор' },
    { id: 'unread', author: 'Без записей' },
  ].map(book => ({ ...book, title, status: 'reading', total_pages: null, created_at: '2026-01-03T00:00:00Z', revision: 1 }))
  const firstDay = '2026-04-04'
  const secondDay = '2026-04-05'
  const writes: unknown[] = []
  await page.route('**/api/books', route => route.fulfill({ json: books }))
  await page.route('**/api/reading/book-stats', route => route.fulfill({ json: [
    { book_id: 'one', last_read_day: firstDay, pages: 7 },
    { book_id: 'two', last_read_day: secondDay, pages: 12 },
  ] }))
  await page.route(/\/api\/reading(?:\?|$)/, async route => {
    if (route.request().method() !== 'GET') {
      writes.push(route.request().postDataJSON())
      return route.abort()
    }
    const day = new URL(route.request().url()).searchParams.get('day')
    if (day !== firstDay && day !== secondDay) return route.continue()
    const book_id = day === firstDay ? 'one' : 'two'
    const pages = day === firstDay ? 7 : 12
    return route.fulfill({ json: {
      day, total_pages: pages, entries: [{ id: book_id, book_id, pages, revision: 1 }], totals: [{ book_id, pages }],
    } })
  })
  await page.goto('/?section=books')
  await login(page)
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const day = journal.getByLabel('День чтения по Москве')
  const book = journal.getByLabel('Книга', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц')
  const first = catalog(page).getByRole('button', { name: `Открыть день чтения 04.04.2026: ${title} · Первый автор`, exact: true })
  const second = catalog(page).getByRole('button', { name: `Открыть день чтения 05.04.2026: ${title} · Второй автор`, exact: true })
  await expect(catalog(page).getByRole('listitem').filter({ hasText: 'Без записей' })
    .getByRole('button', { name: 'Открыть день чтения' })).toHaveCount(0)
  await book.selectOption('two')
  await pages.fill('3')
  if (info.project.name === 'phone') await first.tap()
  else await first.press('Enter')
  await expect(journal.getByRole('heading', { name: 'Записать чтение' })).toBeFocused()
  await expect(day).toHaveValue(firstDay)
  await expect(journal.getByText('7 стр.', { exact: false }).first()).toBeVisible()
  await expect(book).toHaveValue('two')
  await expect(pages).toHaveValue('3')
  expect(writes).toEqual([])

  await journal.getByRole('button', { name: 'Записать страницы', exact: true }).click()
  await expect(journal.getByRole('button', { name: 'Повторить запись страниц' })).toBeVisible()
  await second.click()
  await expect(catalog(page).getByText('Сначала завершите текущее действие в журнале чтения.')).toBeVisible()
  await expect(day).toHaveValue(firstDay)
  await expect(book).toHaveValue('two')
  await expect(pages).toHaveValue('3')
  expect(writes).toEqual([expect.objectContaining({ book_id: 'two', pages: 3, day: firstDay })])
})

test('searches journal books by title and author without changing the catalog or writing the selected draft', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const books = [
    { id: 'woods-a', title: 'Тихий лес', author: 'Семён Берёзкин', status: 'reading' },
    { id: 'woods-b', title: 'Тихий лес', author: 'Анна Орлова', status: 'paused' },
    { id: 'river', title: 'Широкая река', author: 'Павел Ветров', status: 'finished' },
  ].map(book => ({ ...book, revision: 1, total_pages: null, created_at: '2025-01-01T00:00:00Z' }))
  await page.route('**/api/books', route => route.fulfill({ json: books }))
  await page.goto('/?section=books')
  await login(page)
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const picker = journal.getByLabel('Книга', { exact: true })
  const search = journal.getByRole('searchbox', { name: 'Поиск книги для записи по названию или автору' })
  const resultCount = (text: RegExp) => journal.getByRole('status').getByText(text)
  const catalogLink = journal.getByRole('button', { name: 'К каталогу книг', exact: true })
  const catalogSearch = catalog(page).getByRole('searchbox')
  const options = picker.locator('option[value]:not([value=""])')
  const date = journal.getByLabel('День чтения по Москве')
  const pages = journal.getByLabel('Прочитано страниц')
  const writes: string[] = []
  await date.fill('1971-08-13')
  await expect(options).toHaveCount(3)
  await expect(search).toBeEnabled()
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(pathname)
  })

  await expect(resultCount(/Найдено книг:/)).toHaveCount(0)
  await expect(catalogLink).toHaveCount(0)
  await search.fill(' ТИХИИ\u0306 ЛЕС ')
  await expect(resultCount(/^Найдено книг: 2 из 3\.$/)).toBeVisible()
  await expect(options).toHaveText(['Тихий лес · Семён Берёзкин', 'Тихий лес · Анна Орлова'])
  await expect(catalogLink).toHaveCount(0)
  await expect(picker).toHaveValue('')
  await search.fill('  БЕРЕ\u0308ЗКИН ')
  await expect(resultCount(/^Найдено книг: 1 из 3\.$/)).toBeVisible()
  await expect(options).toHaveText(['Тихий лес · Семён Берёзкин'])
  await expect(picker).toHaveValue('')
  await picker.selectOption('woods-a')
  await pages.fill('16')

  await search.fill('Орлова')
  await expect(resultCount(/^Найдено книг: 1 из 3\.$/)).toBeVisible()
  await expect(options).toHaveText(['Тихий лес · Семён Берёзкин', 'Тихий лес · Анна Орлова'])

  await search.fill('неизвестная книга')
  await expect(resultCount(/^Найдено книг: 0 из 3\. По этому запросу книг для записи не найдено\.$/)).toBeVisible()
  await expect(options).toHaveText(['Тихий лес · Семён Берёзкин'])
  await expect(picker.locator('optgroup')).toHaveAttribute('label', 'Выбрана, но не совпадает с поиском')
  await search.press('Enter')
  await catalogSearch.fill('Павел Ветров')
  if (info.project.name === 'phone') await catalogLink.tap()
  else await catalogLink.press('Enter')
  await expect(catalog(page).getByRole('heading', { name: 'Мои книги', exact: true })).toBeFocused()
  await expect(search).toHaveValue('неизвестная книга')
  await expect(catalogSearch).toHaveValue('Павел Ветров')
  await expect(picker).toHaveValue('woods-a')
  await expect(date).toHaveValue('1971-08-13')
  await expect(pages).toHaveValue('16')
  expect(writes).toEqual([])

  await expect(options).toHaveCount(1)
  await expect(catalog(page).getByRole('listitem')).toHaveCount(1)
  await expect(catalog(page).getByText('Широкая река', { exact: true })).toBeVisible()
  await journal.getByRole('button', { name: 'Очистить поиск книги для записи' }).click()
  await expect(resultCount(/Найдено книг:/)).toHaveCount(0)
  await expect(catalogLink).toHaveCount(0)
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(options).toHaveCount(3)
  await expect(catalogSearch).toHaveValue('Павел Ветров')
  await expect(picker).toHaveValue('woods-a')
  await expect(pages).toHaveValue('16')
  expect(writes).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('keeps pages with the exact book when selecting a namesake by author with the keyboard', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await login(page)

  const marker = randomUUID().slice(0, 8)
  const name = `Северный путь ${marker}`
  const authors = [`Лев ${marker}`, `Ирина ${marker}`]
  const labels = authors.map(author => `${name} · ${author}`)
  const view = catalog(page)
  const search = view.getByRole('searchbox')
  const rows = view.getByRole('list', { name: 'Список книг' }).getByRole('listitem')
  const card = (author: string) => rows.filter({ has: page.getByText(author, { exact: true }) })
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const picker = journal.getByLabel('Книга', { exact: true })
  const date = journal.getByLabel('День чтения по Москве')
  const pages = journal.getByLabel('Прочитано страниц')
  const save = journal.getByRole('button', { name: 'Записать страницы', exact: true })
  const totals = journal.getByRole('list', { name: 'Страницы по книгам' })
  const day = info.project.name === 'phone' ? '1973-01-19' : '1973-01-18'

  for (const author of authors) {
    await title(page).fill(name)
    await page.getByLabel('Автор', { exact: true }).fill(author)
    await page.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await expect(card(author)).toBeVisible()
  }
  await date.fill(day)
  for (const [index, amount] of [7, 12].entries()) {
    await picker.selectOption({ label: labels[index] })
    await pages.fill(String(amount))
    await save.click()
    await expect(totals.getByText(`${labels[index]}: ${amount} стр.`, { exact: true })).toBeVisible()
  }
  const writes: unknown[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/reading' && request.method() === 'POST') {
      writes.push(request.postDataJSON())
    }
  })

  await search.fill(marker)
  await expect(rows).toHaveCount(2)
  await expect(card(authors[0]).getByText(/^Записано: 7 стр\./)).toBeVisible()
  await expect(card(authors[1]).getByText(/^Записано: 12 стр\./)).toBeVisible()
  await picker.selectOption({ label: labels[0] })
  await pages.fill('3')
  await search.fill(authors[1].toUpperCase())
  await expect(rows).toHaveCount(1)
  await expect(card(authors[0])).toHaveCount(0)
  await expect(card(authors[1]).getByText(/^Записано: 12 стр\./)).toBeVisible()
  const action = card(authors[1]).getByRole('button', { name: `К записи чтения: ${labels[1]}`, exact: true })
  await action.focus()
  await expect(action).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(picker.locator('option:checked')).toHaveText(labels[1])
  await expect(pages).toBeFocused()
  await expect(pages).toHaveValue('3')
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([])

  const secondId = await picker.inputValue()
  await save.click()
  await expect(totals.getByText(`${labels[1]}: 15 стр.`, { exact: true })).toBeVisible()
  await expect(totals.getByText(`${labels[0]}: 7 стр.`, { exact: true })).toBeVisible()
  await expect(card(authors[1]).getByText(/^Записано: 15 стр\./)).toBeVisible()
  expect(writes).toEqual([expect.objectContaining({ book_id: secondId, day, pages: 3 })])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('explains a finished book only after confirming that its reading history is empty', async ({ page }) => {
  const title = 'Книга без истории'
  const noteText = 'Можно отметить книгу прочитанной без записей в журнале.'
  await page.route('**/api/books', route => route.fulfill({ json: [{
    id: 'manual-finished', title, author: 'Тестовый автор', status: 'finished',
    total_pages: null, created_at: '2000-01-01T00:00:00Z', revision: 1,
  }] }))
  let attempts = 0
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/reading/book-stats', async route => {
    if (++attempts === 1) {
      await gate
      return route.fulfill({ status: 503, json: {} })
    }
    return route.fulfill({ json: [] })
  })
  await page.goto('/?section=books')
  await login(page)
  const view = catalog(page)
  const card = view.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) })
  const status = card.getByText('Прочитана', { exact: true })
  const emptyHistory = card.getByText('Нет записей чтения', { exact: true })
  const note = card.getByText(noteText, { exact: true })
  try {
    await expect(status).toBeVisible()
    await expect(view.getByRole('status').filter({ hasText: 'Загружаем статистику книг' })).toBeVisible()
    await expect(emptyHistory).toHaveCount(0)
    await expect(note).toHaveCount(0)
  } finally {
    release()
  }

  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(request.method())
  })
  await expect(view.getByRole('alert')).toHaveText('Не удалось загрузить статистику книг.')
  await expect(status).toBeVisible()
  await expect(emptyHistory).toHaveCount(0)
  await expect(note).toHaveCount(0)
  await view.getByRole('button', { name: 'Повторить загрузку статистики' }).click()
  await expect(emptyHistory).toBeVisible()
  await expect(note).toBeVisible()
  await expect(status).toBeVisible()
  await expect(card.getByText(/Записано:|Последнее чтение:/)).toHaveCount(0)
  expect(writes).toEqual([])
})
