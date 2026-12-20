import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('explains manual pages only for a successfully loaded empty day', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()

  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const form = page.getByRole('region', { name: 'Новая книга' })
  const title = `Ручная запись ${randomUUID().slice(0, 8)}`
  const author = 'Тестовый автор'
  await form.getByLabel('Название', { exact: true }).fill(title)
  await form.getByLabel('Автор', { exact: true }).fill(author)
  await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()

  const day = phone ? '1976-10-22' : '1976-10-21'
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const empty = journal.getByText('За этот день записей чтения нет.', { exact: true })
  const hint = journal.getByText(/Смена статуса книги не записывает страницы\./)
  const writes: unknown[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/reading' && request.method() === 'POST') {
      writes.push(request.postDataJSON())
    }
  })
  let failOnce = true
  await page.route(url => url.pathname === '/api/reading' && url.searchParams.get('day') === day, route => {
    if (route.request().method() !== 'GET' || !failOnce) return route.continue()
    failOnce = false
    return route.fulfill({ status: 503 })
  })
  await date.fill(day)
  await expect(journal.getByRole('alert')).toHaveText('Не удалось загрузить записи чтения.')
  await expect(empty).toHaveCount(0)
  await expect(hint).toHaveCount(0)

  await journal.getByRole('button', { name: 'Повторить загрузку чтения', exact: true }).click()
  await expect(empty).toBeVisible()
  await expect(hint).toContainText('Страницы вносятся вручную')
  await expect(hint).toBeVisible()

  const list = page.getByRole('region', { name: 'Мои книги' })
  const card = list.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) })
  await card.getByRole('button', { name: `Изменить статус: ${title}`, exact: true }).click()
  await card.getByLabel('Новый статус').selectOption({ label: 'Прочитана' })
  await card.getByRole('button', { name: 'Сохранить статус', exact: true }).click()
  await expect(card.getByText('Прочитана', { exact: true })).toBeVisible()
  await expect(hint).toBeVisible()
  expect(writes).toEqual([])

  const [bookId] = await journal.getByLabel('Книга', { exact: true }).selectOption({ label: `${title} · ${author}` })
  await journal.getByLabel('Прочитано страниц', { exact: true }).fill('19')
  await journal.getByRole('button', { name: 'Записать страницы', exact: true }).click()
  await expect(journal.getByText('За день: 19 стр.', { exact: true })).toBeVisible()
  await expect(hint).toHaveCount(0)
  await expect(empty).toHaveCount(0)
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([{ book_id: bookId, day, operation_id: expect.any(String), pages: 19 }])
})
