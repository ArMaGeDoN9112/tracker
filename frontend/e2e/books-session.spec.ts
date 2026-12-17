import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

async function login(page: Page) {
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
}

test('reopens the book list and statistics after signing in again', async ({ page }) => {
  const name = `Книга для проверки сеанса ${randomUUID().slice(0, 8)}`
  const catalog = page.getByRole('region', { name: 'Мои книги', exact: true })
  const card = catalog.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  const stats = card.getByText(/^Записано: 7 стр\./)
  const picker = page.getByLabel('Книга', { exact: true })
  const pages = page.getByLabel('Прочитано страниц', { exact: true })
  await page.goto('/?section=books')
  await login(page)
  await page.getByLabel('Название', { exact: true }).fill(name)
  await page.getByLabel('Автор', { exact: true }).fill('Тестовый автор')
  await page.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
  await expect(card).toBeVisible()
  await picker.selectOption({ label: `${name} · Тестовый автор` })
  await pages.fill('7')
  await page.getByRole('button', { name: 'Записать страницы', exact: true }).click()
  await expect(stats).toBeVisible()

  let allowRead: () => void = () => {}
  const gate = new Promise<void>(resolve => { allowRead = resolve })
  let gated = false
  await page.route('**/api/reading/book-stats', async route => {
    gated = true
    await gate
    return route.continue()
  }, { times: 1 })

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/(books|reading)(\/|$)/.test(path) && request.method() !== 'GET') writes.push(path)
  })
  let rejected: ReturnType<Page['waitForResponse']> | undefined
  try {
    await page.reload()
    await expect.poll(() => gated).toBe(true)
    await expect(card).toBeVisible()
    await expect(catalog.getByRole('status').filter({ hasText: 'Загружаем статистику книг' })).toBeVisible()
    await picker.selectOption({ label: `${name} · Тестовый автор` })
    await pages.fill('19')

    // Revoke the real synthetic session without setting the app's local UI state:
    // the pending statistics response should trigger the transition to sign-in.
    expect(await page.evaluate(async () => {
      const csrf = await fetch('/api/auth/csrf')
      if (!csrf.ok) return csrf.status
      const { csrf_token } = await csrf.json()
      const logout = await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': csrf_token } })
      return logout.status
    })).toBe(204)
    rejected = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/reading/book-stats' && response.status() === 401,
    { timeout: 10_000 })
  } finally {
    allowRead()
  }
  await rejected
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveText(/Сессия истекла/)
  await expect(catalog).toHaveCount(0)
  await expect(picker).toHaveCount(0)
  await expect(page.getByText(name, { exact: true })).toHaveCount(0)

  const currentList = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/books' && response.ok())
  const currentStats = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/reading/book-stats' && response.ok())
  await login(page)
  await Promise.all([currentList, currentStats])
  await expect(card).toHaveCount(1)
  await expect(stats).toBeVisible()
  await expect(pages).toHaveValue('')
  expect(writes).toEqual([])
})
