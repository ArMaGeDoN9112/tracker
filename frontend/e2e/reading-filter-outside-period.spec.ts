import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('explains why the chosen book filter is inactive in a shorter period', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const journal = page.getByRole('region', { name: 'Записать чтение' })
  const form = page.getByRole('region', { name: 'Новая книга', exact: true })
  const picker = journal.getByLabel('Книга', { exact: true })
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const title = `Период ${randomUUID().slice(0, 8)}`
  const month = phone ? '10' : '04'
  const day = `1977-${month}-28`
  const earlier = `1977-${month}-10`
  const ids: string[] = []
  for (const [author, entryDay, amount] of [['Альфа', day, 8], ['Бета', day, 7], ['Гамма', earlier, 4]] as const) {
    await form.getByLabel('Название', { exact: true }).fill(title)
    await form.getByLabel('Автор', { exact: true }).fill(author)
    await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await date.fill(entryDay)
    const label = `${title} · ${author}`
    ids.push(...await picker.selectOption({ label }))
    await journal.getByLabel('Прочитано страниц').fill(String(amount))
    await journal.getByRole('button', { name: 'Записать страницы', exact: true }).click()
    await expect(journal.getByRole('list', { name: 'Страницы по книгам' })
      .getByText(`${label}: ${amount} стр.`, { exact: true })).toBeVisible()
  }
  await date.fill(day)
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(path)
  })
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const summary = page.getByRole('region', { name: 'Сводка чтения', exact: true })
  await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
  const week = summary.getByRole('button', { name: '7 дней', exact: true })
  const monthPeriod = summary.getByRole('button', { name: '30 дней', exact: true })
  const filter = summary.getByLabel('Фильтр итогов по книге')
  const rows = summary.getByRole('list', { name: 'Страницы по книгам за период' }).getByRole('listitem')
  const hint = summary.getByText('В этом периоде нет записей по выбранной книге. Показаны все книги с чтением.', { exact: true })
  await monthPeriod.click()
  await expect(summary.getByText('Всего: 19 стр.', { exact: true })).toBeVisible()
  await summary.getByRole('button', { name: 'Итоги по книгам', exact: true }).click()
  await filter.selectOption(ids[2])
  await expect(rows).toHaveText([`${title} · Гамма: 4 стр.`])
  await expect(hint).toHaveCount(0)

  if (phone) await week.tap()
  else await week.press('Enter')
  await expect(summary.getByText('Всего: 15 стр.', { exact: true })).toBeVisible()
  await expect(filter).toHaveValue('')
  await expect(hint).toBeVisible()
  await expect(rows).toHaveText([`${title} · Альфа: 8 стр.`, `${title} · Бета: 7 стр.`])
  await expect(summary.getByText('Показано книг: 2 из 2.', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await monthPeriod.click()
  await expect(summary.getByText('Всего: 19 стр.', { exact: true })).toBeVisible()
  await expect(filter).toHaveValue(ids[2])
  await expect(rows).toHaveText([`${title} · Гамма: 4 стр.`])
  await expect(hint).toHaveCount(0)
  await expect(page.getByLabel('День по Москве:', { exact: true })).toHaveValue(day)
  expect(writes).toEqual([])
})
