import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('home-screen launch keeps access private and opens the quick actions', async ({ context, page, request }) => {
  await page.goto('/')
  const manifestUrl = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(manifestUrl).toBeTruthy()
  const manifest = await (await request.get(manifestUrl!)).json()
  expect(manifest).toMatchObject({ id: '/', scope: '/', start_url: '/', display: 'standalone' })
  expect(manifest.icons).toEqual(expect.arrayContaining([
    expect.objectContaining({ sizes: '192x192', purpose: 'any' }),
    expect.objectContaining({ sizes: '512x512', purpose: 'any' }),
    expect.objectContaining({ sizes: '512x512', purpose: 'maskable' }),
  ]))

  const appleIconUrl = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')
  expect(appleIconUrl).toBeTruthy()
  for (const { src, sizes } of [...manifest.icons, { src: appleIconUrl, sizes: '180x180' }]) {
    const dimensions = await page.evaluate(async (url: string) => {
      const icon = new Image()
      icon.src = url
      await icon.decode()
      return `${icon.naturalWidth}x${icon.naturalHeight}`
    }, src)
    expect(dimensions).toBe(sizes)
  }

  await page.goto(manifest.start_url)
  await expect(page.getByRole('heading', { name: 'Вход в дневник' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Записать сахар/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'К привычкам', exact: true })).toHaveCount(0)
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Календарь', exact: true, level: 1 })).toBeVisible()

  const relaunched = await context.newPage()
  await relaunched.goto(manifest.start_url)
  await relaunched.getByRole('button', { name: /Записать сахар/ }).click()
  await expect(relaunched.getByRole('heading', { name: 'Ввод сахара' })).toBeVisible()
  await relaunched.goto(manifest.start_url)
  await relaunched.getByRole('button', { name: /Добавить еду/ }).click()
  await expect(relaunched.getByRole('heading', { name: 'Ввод питания' })).toBeVisible()
  await relaunched.goto(manifest.start_url)
  const habitsShortcut = relaunched.getByRole('button', { name: 'К привычкам', exact: true })
  await expect(habitsShortcut).toBeInViewport()
  expect(await relaunched.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await habitsShortcut.click()
  const habitsHeading = relaunched.getByRole('heading', { name: 'Привычки', exact: true, level: 1 })
  await expect(habitsHeading).toBeFocused()
  await expect(habitsShortcut).toHaveCount(0)
  const name = `Зарядка ${randomUUID().slice(0, 8)}`
  await relaunched.getByLabel('Название', { exact: true }).fill(name)
  await relaunched.getByRole('button', { name: 'Добавить привычку' }).click()
  const daily = relaunched.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem').filter({ hasText: name })
  await expect(daily.getByRole('status')).toHaveText('Нет записи')
  await daily.getByRole('button', { name: 'Выполнено', exact: true }).click()
  await expect(daily.getByRole('status')).toHaveText('Выполнено')
  await relaunched.goBack()
  await expect(relaunched.getByRole('heading', { name: 'Календарь', exact: true, level: 1 })).toBeVisible()
  await expect(habitsShortcut).toBeVisible()
  expect(await relaunched.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0)
})

test('startup retries a lost session check without reloading or opening private data early', async ({ context, page }) => {
  await page.goto('/')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Календарь', exact: true, level: 1 })).toBeVisible()

  const relaunched = await context.newPage()
  const apiRequests: string[] = []
  relaunched.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) {
      apiRequests.push(`${request.method()} ${new URL(request.url()).pathname}`)
    }
  })
  let attempts = 0
  let release!: () => void
  const allowed = new Promise<void>(resolve => { release = resolve })
  await relaunched.route('**/api/auth/session', async route => {
    attempts += 1
    if (attempts === 1) return route.abort('internetdisconnected')
    if (attempts === 2) return route.fulfill({ status: 503 })
    await allowed
    await route.continue()
  })
  await relaunched.goto('/')
  let navigations = 0
  relaunched.on('framenavigated', frame => { if (frame === relaunched.mainFrame()) navigations += 1 })
  const retry = relaunched.getByRole('button', { name: 'Повторить подключение', exact: true })
  const calendar = relaunched.getByRole('heading', { name: 'Календарь', exact: true, level: 1 })
  await expect(retry).toBeVisible()
  expect(apiRequests).toEqual(['GET /api/auth/session'])
  await expect(calendar).toHaveCount(0)

  await retry.click()
  await expect.poll(() => attempts).toBe(2)
  await expect(retry).toBeFocused()
  await expect(calendar).toHaveCount(0)

  try {
    await retry.press('Enter')
    await expect(relaunched.getByRole('status')).toHaveText('Проверяем вход…')
    await expect(calendar).toHaveCount(0)
    await expect.poll(() => apiRequests.length).toBe(3)
    expect(apiRequests).toEqual(Array(3).fill('GET /api/auth/session'))
  } finally {
    release()
  }
  await expect(calendar).toBeFocused()
  await expect(relaunched.getByRole('button', { name: /Записать сахар/ })).toBeVisible()
  expect(navigations).toBe(0)
  expect(apiRequests.every(request => request.startsWith('GET '))).toBe(true)
})

test('startup retry opens the login form when there is no session', async ({ page }) => {
  await page.route('**/api/auth/session', route => route.abort('internetdisconnected'), { times: 1 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Повторить подключение', exact: true }).click()
  await expect(page.getByLabel('Логин')).toBeFocused()
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled()
  await expect(page.getByRole('navigation', { name: 'Разделы' })).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('opens the current Moscow reading day directly from a fresh home-screen launch', async ({ context, page }) => {
  await page.goto('/')
  const shortcutName = 'К чтению'
  await expect(page.getByRole('heading', { name: 'Вход в дневник' })).toBeVisible()
  await expect(page.getByRole('button', { name: shortcutName, exact: true })).toHaveCount(0)
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Календарь', exact: true, level: 1 })).toBeVisible()

  const app = await context.newPage()
  await app.setViewportSize({ width: 320, height: 720 })
  const writes: string[] = []
  app.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && request.method() !== 'GET') writes.push(path)
  })
  // A date on the diary's calendar must not become the reading day.
  await app.goto('/?section=calendar&day=1990-06-15')
  const shortcut = app.getByRole('button', { name: shortcutName, exact: true })
  await expect(shortcut).toBeInViewport()
  expect(await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const dayResponse = app.waitForResponse(response => {
    const { pathname, search } = new URL(response.url())
    return pathname === '/api/reading' && search === '' && response.request().method() === 'GET'
  })
  await shortcut.focus()
  await shortcut.press('Enter')
  await expect(app.getByRole('heading', { name: 'Книги', exact: true, level: 1 })).toBeFocused()
  await expect(app.getByRole('heading', { name: 'Записать чтение', exact: true })).toBeVisible()
  const response = await dayResponse
  expect(response.ok()).toBe(true)
  const { day } = await response.json() as { day: string }
  const readingDay = app.getByLabel('День чтения по Москве', { exact: true })
  await expect(readingDay).toHaveValue(day)
  expect(day).not.toBe('1990-06-15')
  await expect(shortcut).toHaveCount(0)
  await readingDay.fill('1999-06-15')
  await expect(readingDay).toHaveValue('1999-06-15')
  await app.goBack()
  await expect(app.getByRole('heading', { name: 'Календарь', exact: true, level: 1 })).toBeVisible()
  await expect(app).toHaveURL(/[?&]day=1990-06-15/)
  await expect(shortcut).toBeVisible()
  await shortcut.click()
  await expect(readingDay).toHaveValue('1999-06-15')
  expect(writes).toEqual([])
})

test('startup retries after sign-out in another tab without restoring the private view', async ({ context, page }, info) => {
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const name = `Синтетическая привычка ${randomUUID().slice(0, 8)}`
  await page.getByLabel('Название', { exact: true }).fill(name)
  await page.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
  await expect(page.getByText(name, { exact: true })).toBeVisible()

  const app = await context.newPage()
  if (info.project.name === 'phone') await app.setViewportSize({ width: 320, height: 720 })
  const requests: string[] = []
  app.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/')) requests.push(`${request.method()} ${path}`)
  })
  let attempts = 0
  let release = () => {}
  const available = new Promise<void>(resolve => { release = resolve })
  await app.route('**/api/auth/session', async route => {
    if (++attempts === 1) return route.abort('internetdisconnected')
    await available
    await route.continue()
  })
  await app.goto('/?section=habits')
  let navigations = 0
  app.on('framenavigated', frame => { if (frame === app.mainFrame()) navigations += 1 })
  const retry = app.getByRole('button', { name: 'Повторить подключение', exact: true })
  const privateView = app.getByRole('heading', { name: 'Привычки', exact: true, level: 1 })
  await expect(retry).toBeVisible()
  expect(requests).toEqual(['GET /api/auth/session'])
  await expect(privateView).toHaveCount(0)

  const response = app.waitForResponse(res => new URL(res.url()).pathname === '/api/auth/session')
  try {
    await retry.press('Enter')
    await expect(app.getByRole('status')).toHaveText('Проверяем вход…')
    await expect.poll(() => attempts).toBe(2)
    await expect(app.getByText(name, { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Выйти', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Вход в дневник' })).toBeVisible()
    await expect(privateView).toHaveCount(0)
  } finally {
    release()
  }
  expect((await response).status()).toBe(401)
  await expect(app.getByLabel('Логин')).toBeFocused()
  await expect(app.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled()
  await expect(app.getByRole('alert')).toHaveCount(0)
  await expect(app.getByRole('navigation', { name: 'Разделы' })).toHaveCount(0)
  await expect(privateView).toHaveCount(0)
  await expect(app.getByText(name, { exact: true })).toHaveCount(0)
  expect(requests).toEqual(Array(2).fill('GET /api/auth/session'))
  expect(navigations).toBe(0)
})

test('reopens habits and books from the home screen and reloads each section without writes', async ({ context, page }) => {
  await page.goto('/')
  const manifestUrl = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(manifestUrl).toBeTruthy()
  const { start_url: start } = await (await page.request.get(manifestUrl!)).json() as { start_url: string }
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const calendar = { name: 'Календарь', exact: true, level: 1 } as const
  await expect(page.getByRole('heading', calendar)).toBeVisible()

  const app = await context.newPage()
  await app.setViewportSize({ width: 320, height: 720 })
  const writes: string[] = []
  app.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  const tabs = app.getByRole('navigation', { name: 'Страницы трекеров' })
  for (const [section, shortcutName, title, tab, action, resource] of [
    ['habits', 'К привычкам', 'Привычки', 'Мои привычки', 'Добавить привычку', '/api/habits'],
    ['books', 'К чтению', 'Книги', 'Книги', 'Добавить книгу', '/api/books'],
  ] as const) {
    await app.goto(start)
    await expect(app.getByRole('heading', calendar)).toBeVisible()
    const heading = app.getByRole('heading', { name: title, exact: true, level: 1 })
    const waitForCatalog = () => app.waitForResponse(response =>
      new URL(response.url()).pathname === resource && response.request().method() === 'GET',
    )
    const [opened] = await Promise.all([
      waitForCatalog(),
      app.getByRole('button', { name: shortcutName, exact: true }).click(),
    ])
    expect(opened.ok()).toBe(true)
    await expect(heading).toBeFocused()
    const [reloaded] = await Promise.all([waitForCatalog(), app.reload()])
    expect(reloaded.ok()).toBe(true)
    await expect(app).toHaveURL(url => url.searchParams.get('section') === section)
    await expect(heading).toBeVisible()
    await expect(tabs.getByRole('link', { name: tab, exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(app.getByRole('button', { name: action, exact: true })).toBeEnabled()
    await expect(app.getByRole('heading', calendar)).toHaveCount(0)
  }
  expect(writes).toEqual([])
})

test('home-screen launch keeps habits available when the books catalog fails and recovers', async ({ context, page }) => {
  await page.goto('/')
  const manifestUrl = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(manifestUrl).toBeTruthy()
  const { start_url: start } = await (await page.request.get(manifestUrl!)).json() as { start_url: string }
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const calendar = { name: 'Календарь', exact: true, level: 1 } as const
  await expect(page.getByRole('heading', calendar)).toBeVisible()

  const title = `Книга для проверки запуска ${randomUUID()}`
  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const seeded = await page.request.post('/api/books', {
    headers: { Origin: 'https://localhost:5173', 'X-CSRF-Token': (await csrf.json()).csrf_token },
    data: { operation_id: randomUUID(), title, author: 'Тестовый автор', status: 'reading' },
  })
  expect(seeded.ok()).toBe(true)

  const app = await context.newPage()
  await app.setViewportSize({ width: 320, height: 720 })
  const writes: string[] = []
  app.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  let available = false
  let reads = 0
  await app.route('**/api/books', async route => {
    expect(route.request().method()).toBe('GET')
    reads++
    if (available) await route.continue()
    else await route.fulfill({ status: 503 })
  })

  await app.goto(start)
  await expect(app.getByRole('heading', calendar)).toBeVisible()
  expect(reads).toBe(0)
  await app.getByRole('button', { name: 'К чтению', exact: true }).click()
  const catalog = app.getByRole('region', { name: 'Мои книги', exact: true })
  const tabs = app.getByRole('navigation', { name: 'Страницы трекеров' })
  const alert = catalog.getByRole('alert')
  await expect(alert).toHaveText('Не удалось загрузить список книг.')
  await expect(catalog.getByText(title, { exact: true })).toHaveCount(0)

  const [habits] = await Promise.all([
    app.waitForResponse(response => new URL(response.url()).pathname === '/api/habits' && response.request().method() === 'GET'),
    tabs.getByRole('link', { name: 'Мои привычки', exact: true }).click(),
  ])
  expect(habits.ok()).toBe(true)
  await expect(app.getByRole('heading', { name: 'Привычки', exact: true, level: 1 })).toBeVisible()
  await expect(app.getByRole('button', { name: 'Добавить привычку', exact: true })).toBeEnabled()
  await expect(catalog).toHaveCount(0)
  expect(reads).toBe(1)

  await tabs.getByRole('link', { name: 'Книги', exact: true }).click()
  await expect(alert).toHaveText('Не удалось загрузить список книг.')
  available = true
  await catalog.getByRole('button', { name: 'Повторить загрузку книг', exact: true }).click()
  await expect(catalog.getByText(title, { exact: true })).toBeVisible()
  await expect(alert).toHaveCount(0)
  await expect(app).toHaveURL(url => url.searchParams.get('section') === 'books')
  expect(reads).toBe(3)
  expect(writes).toEqual([])
})
