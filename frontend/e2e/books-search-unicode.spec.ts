import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('normalizes equivalent Cyrillic letters but searches punctuation literally', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const form = page.getByRole('region', { name: 'Новая книга' })
  const catalogue = page.getByRole('region', { name: 'Мои книги' })
  const suffix = randomUUID().slice(0, 8)
  const author = 'Тестовый автор'
  const first = `Сине-Зелёный ${suffix}`
  const second = `Сине–Зелёный ${suffix}`
  const third = `Сине Зелёный ${suffix}`
  const cards = catalogue.getByRole('list', { name: 'Список книг', exact: true })
  for (const title of [first, second, third]) {
    await form.getByLabel('Название', { exact: true }).fill(title)
    await form.getByLabel('Автор', { exact: true }).fill(author)
    await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await expect(cards.getByText(title, { exact: true })).toBeVisible()
  }
  const search = catalogue.getByRole('searchbox', { name: 'Поиск по названию или автору' })
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(request.method())
    }
  })
  for (const [title, query] of [
    [first, `  СИНЕ-ЗЕЛЁНЫЙ ${suffix}  `.normalize('NFD')],
    [second, `сине–зелёный ${suffix}`.normalize('NFD')],
    [third, `сине зелёный ${suffix}`.normalize('NFD')],
  ]) {
    expect(query).toContain('\u0308')
    await search.fill(query)
    await expect(cards.getByRole('listitem')).toHaveCount(1)
    await expect(cards.getByText(title, { exact: true })).toBeVisible()
  }
  await search.fill(`зелёный ${suffix}`.normalize('NFD'))
  await expect(cards.getByRole('listitem')).toHaveCount(3)
  expect(writes).toEqual([])
})
