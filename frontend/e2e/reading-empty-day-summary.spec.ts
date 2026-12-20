import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('distinguishes a confirmed empty reading day from its nonempty period', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  const month = phone ? '1974-04' : '1974-02'
  const readDay = month + '-11'
  const emptyDay = month + '-12'
  const label = `Сводка с пустой датой ${randomUUID().slice(0, 8)}`
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const form = page.getByRole('region', { name: 'Новая книга' })
  await form.getByLabel('Название', { exact: true }).fill(label)
  await form.getByLabel('Автор', { exact: true }).fill('Тестовый автор')
  await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  await journal.getByLabel('День чтения по Москве').fill(readDay)
  await journal.getByLabel('Книга', { exact: true }).selectOption({ label: `${label} · Тестовый автор` })
  await journal.getByLabel('Прочитано страниц').fill('13')
  await journal.getByRole('button', { name: 'Записать страницы' }).click()
  await expect(journal.getByText('За день: 13 стр.', { exact: true })).toBeVisible()

  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/reading') && request.method() !== 'GET') writes.push(pathname)
  })
  await page.getByRole('link', { name: 'Мои привычки', exact: true }).click()
  const reading = page.getByRole('region', { name: 'Чтение', exact: true })
  const summary = reading.getByRole('region', { name: 'Сводка чтения', exact: true })
  const totals = summary.getByText('Всего: 13 стр.', { exact: true })
  const hint = summary.getByText(/Итог относится ко всему периоду:/)
  await expect(reading.getByText('Выполнено · 13 стр.', { exact: true })).toBeVisible()
  await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
  await expect(totals).toBeVisible()
  await expect(hint).toHaveCount(0)

  let failDaily = true
  await page.route(url => url.pathname === '/api/reading' && url.searchParams.get('day') === emptyDay, route => {
    if (!failDaily) return route.continue()
    failDaily = false
    return route.fulfill({ status: 503 })
  })
  await page.getByLabel('День по Москве:', { exact: true }).fill(emptyDay)
  await expect(reading.getByText('Не удалось загрузить итог чтения.', { exact: true })).toBeVisible()
  await expect(totals).toBeVisible()
  await expect(hint).toHaveCount(0)
  await reading.getByRole('button', { name: 'Повторить загрузку итога чтения' }).click()
  const calendarMonth = month.slice(-2)
  await expect(hint).toHaveText(`За 12.${calendarMonth}.1974 записей нет. Итог относится ко всему периоду: 06.${calendarMonth}.1974 – 12.${calendarMonth}.1974.`)
  await expect(hint.locator('time')).toHaveCount(3)

  let failPeriod = true
  await page.route(url => url.pathname === '/api/reading/summary' && url.searchParams.get('days') === '30', route => {
    if (!failPeriod) return route.continue()
    failPeriod = false
    return route.fulfill({ status: 503 })
  })
  await summary.getByRole('button', { name: '30 дней', exact: true }).click()
  await expect(summary.getByRole('alert')).toHaveText('Не удалось загрузить сводку чтения.')
  await expect(hint).toHaveCount(0)
  await summary.getByRole('button', { name: 'Повторить загрузку сводки чтения' }).click()
  await expect(totals).toBeVisible()
  await expect(hint.locator('time').nth(1)).toHaveAttribute('datetime', phone ? '1974-03-14' : '1974-01-14')
  await expect(hint.locator('time').nth(2)).toHaveAttribute('datetime', emptyDay)
  await page.getByLabel('День по Москве:', { exact: true }).fill(month + '-01')
  await expect(summary.getByText('Всего: 0 стр.', { exact: true })).toBeVisible()
  await expect(hint).toHaveCount(0)
  expect(writes).toEqual([])
})
