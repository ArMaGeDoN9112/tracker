import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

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
