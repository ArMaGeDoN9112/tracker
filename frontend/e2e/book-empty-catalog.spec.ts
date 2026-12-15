import { expect, test } from '@playwright/test'

test('offers a keyboard shortcut to the first book form only for a confirmed empty catalog', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  let attempts = 0
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/books', async route => {
    if (route.request().method() !== 'GET') return route.abort()
    if (++attempts === 1) {
      await gate
      return route.fulfill({ status: 503, json: {} })
    }
    return route.fulfill({ json: attempts === 2 ? [] : [{
      id: 'existing-book', title: 'Книга в каталоге', author: 'Тестовый автор',
      status: 'reading', total_pages: null, revision: 1, created_at: '2000-01-01T00:00:00Z',
    }] })
  })
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/(books|reading)(\/|$)/.test(path) && request.method() !== 'GET') writes.push(path)
  })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const catalog = page.getByRole('region', { name: 'Мои книги' })
  const shortcut = catalog.getByRole('button', { name: 'К форме добавления книги', exact: true })
  try {
    await expect(catalog.getByRole('status').filter({ hasText: 'Загружаем книги' })).toBeVisible()
    await expect(shortcut).toHaveCount(0)
  } finally { release() }
  await expect(catalog.getByRole('alert')).toHaveText('Не удалось загрузить список книг.')
  await expect(shortcut).toHaveCount(0)
  await catalog.getByRole('button', { name: 'Повторить загрузку книг', exact: true }).click()
  const date = page.getByLabel('День чтения по Москве', { exact: true })
  await date.fill('2000-07-12')
  const form = page.getByRole('region', { name: 'Новая книга' })
  const title = form.getByLabel('Название', { exact: true })
  const author = form.getByLabel('Автор', { exact: true })
  await title.fill('Несохранённое название')
  await author.fill('Несохранённый автор')
  await expect(shortcut).toBeVisible()
  expect(await shortcut.evaluate(el => el.getBoundingClientRect().height >= 44)).toBe(true)
  await shortcut.focus()
  await page.keyboard.press('Enter')
  await expect(title).toBeFocused()
  await expect(title).toHaveValue('Несохранённое название')
  await expect(author).toHaveValue('Несохранённый автор')
  await expect(date).toHaveValue('2000-07-12')
  expect(writes).toEqual([])

  await page.reload()
  await expect(catalog.getByText('Книга в каталоге', { exact: true })).toBeVisible()
  await expect(shortcut).toHaveCount(0)
  await catalog.getByLabel('Поиск по названию или автору', { exact: true }).fill('Несовпадение')
  await expect(catalog.getByText('По этому запросу книг не найдено.', { exact: true })).toBeVisible()
  await expect(shortcut).toHaveCount(0)
  expect(writes).toEqual([])
})
