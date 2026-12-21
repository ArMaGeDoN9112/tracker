import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps catalogue title order and the Moscow day on return from the reading summary', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  // The backend is shared: separate projects by month and repeats by year.
  const year = 1937 + info.repeatEachIndex
  const month = phone ? '02' : '04'
  const recordedDay = `${year}-${month}-04`
  const summaryEnd = `${year}-${month}-08`
  const suffix = randomUUID().slice(0, 8)
  const first = `Атлас ${suffix}`
  const last = `Якорь ${suffix}`
  const label = `${last} · Тестовый автор`

  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const catalogue = page.getByRole('region', { name: 'Мои книги', exact: true })
  const list = catalogue.getByRole('list', { name: 'Список книг', exact: true }).locator('strong')
  const form = page.getByRole('region', { name: 'Новая книга', exact: true })
  const journal = page.getByRole('region', { name: 'Записать чтение', exact: true })
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  for (const title of [last, first]) {
    await form.getByLabel('Название', { exact: true }).fill(title)
    await form.getByLabel('Автор', { exact: true }).fill('Тестовый автор')
    await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
    await expect(catalogue.getByText(title, { exact: true })).toBeVisible()
  }
  await date.fill(recordedDay)
  await journal.getByLabel('Книга', { exact: true }).selectOption({ label })
  await journal.getByLabel('Прочитано страниц').fill('13')
  await journal.getByRole('button', { name: 'Записать страницы', exact: true }).click()
  const journalTotal = journal.getByRole('list', { name: 'Страницы по книгам', exact: true })
  await expect(journalTotal.getByText(`${label}: 13 стр.`, { exact: true })).toBeVisible()

  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  const search = catalogue.getByLabel('Поиск по названию или автору', { exact: true })
  const sort = catalogue.getByLabel('Порядок книг', { exact: true })
  await search.fill(suffix)
  await expect(list).toHaveText([last, first])
  await sort.selectOption('title')
  await expect(list).toHaveText([first, last])

  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  const habitDay = page.getByLabel('День по Москве:', { exact: true })
  const habit = page.getByRole('region', { name: 'Чтение', exact: true })
  const summary = habit.getByRole('region', { name: 'Сводка чтения', exact: true })
  const toggle = summary.getByRole('button', { name: 'Сводка чтения', exact: true })
  await habitDay.fill(summaryEnd)
  await toggle.click()
  await expect(summary.getByRole('status')).toHaveText('Всего: 13 стр.')
  await summary.getByText('Чтение по дням', { exact: true }).click()
  const openDay = summary.getByRole('button', { name: `Открыть день чтения 04.${month}.${year}`, exact: true })
  if (phone) await openDay.tap()
  else await openDay.press('Enter')
  await expect(habitDay).toHaveValue(recordedDay)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(habit.getByRole('status')).toHaveText('Выполнено · 13 стр.')
  const habitsUrl = page.url()
  expect(new URL(habitsUrl).searchParams.get('section')).toBe('habits')
  await habit.getByRole('link', { name: 'Открыть книги', exact: true }).click()
  await expect(date).toHaveValue(recordedDay)
  await expect(journalTotal.getByText(`${label}: 13 стр.`, { exact: true })).toBeVisible()

  const journalSearch = journal.getByRole('searchbox', { name: 'Поиск книги для записи по названию или автору' })
  await journalSearch.fill(`нет совпадений ${suffix}`)
  const openCatalogue = journal.getByRole('button', { name: 'К каталогу книг', exact: true })
  if (phone) await openCatalogue.tap()
  else await openCatalogue.press('Enter')
  await expect(catalogue.getByRole('heading', { name: 'Мои книги', exact: true })).toBeFocused()
  await expect(sort).toHaveValue('title')
  await expect(search).toHaveValue(suffix)
  await expect(list).toHaveText([first, last])
  await expect(date).toHaveValue(recordedDay)
  await expect(journalTotal.getByText(`${label}: 13 стр.`, { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  // Browser history restores the section, while both screens retain the
  // shared historical working day selected in the summary.
  const booksUrl = page.url()
  expect(new URL(booksUrl).searchParams.get('section')).toBe('books')
  await page.goBack()
  await expect(page).toHaveURL(habitsUrl)
  await expect(page.getByRole('heading', { name: 'Привычки', exact: true, level: 1 })).toBeVisible()
  await expect(habitDay).toHaveValue(recordedDay)
  await expect(habit.getByRole('status')).toHaveText('Выполнено · 13 стр.')
  await page.goForward()
  await expect(page).toHaveURL(booksUrl)
  await expect(page.getByRole('heading', { name: 'Книги', exact: true, level: 1 })).toBeVisible()
  await expect(date).toHaveValue(recordedDay)
  await expect(journalTotal.getByText(`${label}: 13 стр.`, { exact: true })).toBeVisible()
  expect(writes).toEqual([])
})
