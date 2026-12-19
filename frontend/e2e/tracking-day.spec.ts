import { expect, test } from '@playwright/test'

test('uses the same bounded date controls with a keyboard in habits and reading', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()

  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method())) {
      writes.push(request.method())
    }
  })

  const habits = page.getByRole('group', { name: 'День привычек', exact: true })
  const reading = page.getByRole('group', { name: 'День чтения', exact: true })
  const habitDay = habits.getByLabel('День по Москве:', { exact: true })
  const readingDay = reading.getByLabel('День чтения по Москве', { exact: true })
  await expect(habitDay).toBeVisible()
  const today = await habitDay.inputValue()
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  await expect(habits.getByRole('button', { name: 'Следующий день', exact: true })).toBeDisabled()
  await habitDay.fill('2000-03-01')
  await habits.getByRole('button', { name: 'Предыдущий день', exact: true }).press('Enter')
  await expect(habitDay).toHaveValue('2000-02-29')
  await expect(habits.getByRole('button', { name: 'Обновить', exact: true })).toBeEnabled()
  await page.getByRole('link', { name: 'Открыть книги', exact: true }).click()
  await expect(readingDay).toHaveValue('2000-02-29')
  await expect(readingDay).toHaveAttribute('max', today)
  await reading.getByRole('button', { name: 'Следующий день', exact: true }).press('Space')
  await expect(readingDay).toHaveValue('2000-03-01')
  await reading.getByRole('button', { name: 'Сегодня', exact: true }).press('Enter')
  await expect(readingDay).toHaveValue(today)
  await expect(reading.getByRole('button', { name: 'Следующий день', exact: true })).toBeDisabled()
  await expect(reading.getByRole('button', { name: 'Обновить', exact: true })).toHaveCount(0)
  expect(await reading.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  expect(writes).toEqual([])
})

test('keeps date navigation keyboard-accessible at 320px with double-sized text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()

  const habits = page.getByRole('group', { name: 'День привычек', exact: true })
  const reading = page.getByRole('group', { name: 'День чтения', exact: true })
  const habitDay = habits.getByLabel('День по Москве:', { exact: true })
  await expect(habitDay).toBeVisible()
  const fontSize = (node: Element) => parseFloat(getComputedStyle(node).fontSize)
  const habitToday = habits.getByRole('button', { name: 'Сегодня', exact: true })
  const originalSize = await habitToday.evaluate(fontSize)
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  expect(await habitToday.evaluate(fontSize)).toBeCloseTo(originalSize * 2)
  const today = await habitDay.inputValue()
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  const previousMoscowDay = new Date(`${today}T00:00:00Z`)
  previousMoscowDay.setUTCDate(previousMoscowDay.getUTCDate() - 1)
  const yesterdayValue = previousMoscowDay.toISOString().slice(0, 10)
  const hintText = 'Будущие даты по Москве недоступны.'
  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(pathname)
  })

  for (const [group, input] of [[habits, 'День по Москве:'], [reading, 'День чтения по Москве']] as const) {
    if (group === reading) await page.getByRole('link', { name: 'Открыть книги', exact: true }).click()
    const date = group.getByLabel(input, { exact: true })
    const todayButton = group.getByRole('button', { name: 'Сегодня', exact: true })
    const yesterday = group.getByRole('button', { name: 'Вчера', exact: true })
    const previous = group.getByRole('button', { name: 'Предыдущий день', exact: true })
    const next = group.getByRole('button', { name: 'Следующий день', exact: true })
    await expect(date).toHaveAttribute('max', today)

    for (const button of [todayButton, yesterday, previous, next]) {
      await expect(button).toBeVisible()
      expect(await button.evaluate(element => {
        const box = element.getBoundingClientRect()
        const text = document.createRange()
        text.selectNodeContents(element)
        const lines = [...text.getClientRects()].filter(line => line.width > 0)
        return box.height >= 44 && box.left >= 0 && box.right <= innerWidth + 1
          && lines.length > 0 && lines.every(line => line.left >= box.left - 1 && line.right <= box.right + 1)
      })).toBe(true)
    }
    await todayButton.press('Enter')
    await expect(date).toHaveValue(today)
    await expect(next).toBeDisabled()
    const hint = group.getByText(hintText, { exact: true })
    await expect(date).toHaveAccessibleDescription(hintText)
    await expect(hint).toBeVisible()
    await hint.scrollIntoViewIfNeeded()
    expect(await hint.evaluate(element => {
      const group = element.closest('[role="group"]')!
      const box = group.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(element)
      const lines = [...range.getClientRects()].filter(line => line.width > 0)
      return lines.length > 1 && lines.every(line =>
        line.left >= Math.max(0, box.left) - 1 && line.right <= Math.min(innerWidth, box.right) + 1
        && line.top >= box.top - 1 && line.bottom <= box.bottom + 1
      )
    })).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    await todayButton.focus()
    await page.keyboard.press('Tab')
    await expect(yesterday).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(date).toHaveValue(yesterdayValue)
    await expect(next).toBeEnabled()
    await expect(hint).toHaveCount(0)
    await expect(date).not.toHaveAccessibleDescription(hintText)
    await next.press('Enter')
    await expect(date).toHaveValue(today)
    await expect(next).toBeDisabled()
    await expect(hint).toBeVisible()
    await date.fill('1974-04-15')
    await expect(date).toHaveValue('1974-04-15')
    await todayButton.focus()
    await page.keyboard.press('Tab')
    await expect(yesterday).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(previous).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(date).toHaveValue('1974-04-14')
    await page.keyboard.press('Tab')
    await expect(next).toBeFocused()
    await page.keyboard.press('Space')
    await expect(date).toHaveValue('1974-04-15')
  }
  expect(writes).toEqual([])
})

test('highlights only the matching Moscow shortcut across a month boundary and empty days', async ({ page }) => {
  const firstOfMarch = '1980-03-01'
  const leapDay = '1980-02-29'
  await page.setViewportSize({ width: 320, height: 720 })
  await page.clock.setFixedTime(new Date('2099-12-01T04:30:00Z'))
  // Serve real empty historical days while controlling the server's default Moscow day.
  await page.route(/\/api\/(?:habits\/marks|reading)(?:\?.*)?$/, async route => {
    const url = new URL(route.request().url())
    if (route.request().method() !== 'GET' || url.searchParams.has('day')) return route.continue()
    url.searchParams.set('day', firstOfMarch)
    return route.fulfill({ response: await route.fetch({ url: url.href }) })
  })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const habits = page.getByRole('group', { name: 'День привычек', exact: true })
  const reading = page.getByRole('group', { name: 'День чтения', exact: true })
  const habitDay = habits.getByLabel('День по Москве:', { exact: true })
  const readingDay = reading.getByLabel('День чтения по Москве', { exact: true })
  const today = (g: typeof habits) => g.getByRole('button', { name: 'Сегодня', exact: true })
  const yesterday = (g: typeof habits) => g.getByRole('button', { name: 'Вчера', exact: true })
  const assertPressed = async (group: typeof habits, expected: 'today' | 'yesterday' | 'neither') => {
    await expect(today(group)).toHaveAttribute('aria-pressed', String(expected === 'today'))
    await expect(yesterday(group)).toHaveAttribute('aria-pressed', String(expected === 'yesterday'))
    await expect(today(group)).toHaveCSS('font-weight', expected === 'today' ? '700' : '500')
    await expect(yesterday(group)).toHaveCSS('font-weight', expected === 'yesterday' ? '700' : '500')
  }

  await expect(habitDay).toHaveValue(firstOfMarch)
  await expect(habitDay).toHaveAttribute('max', firstOfMarch)
  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(pathname)
  })
  await assertPressed(habits, 'today')
  await habitDay.fill(leapDay)
  await assertPressed(habits, 'yesterday')
  await expect(page.getByRole('region', { name: 'Чтение', exact: true }).getByRole('status')).toHaveText('Нет записи')

  await page.getByRole('link', { name: 'Открыть книги', exact: true }).click()
  await expect(readingDay).toHaveValue(leapDay)
  await assertPressed(reading, 'yesterday')
  await expect(page.getByText('За этот день записей чтения нет.', { exact: true })).toBeVisible()
  await reading.getByRole('button', { name: 'Предыдущий день', exact: true }).press('Enter')
  await expect(readingDay).toHaveValue('1980-02-28')
  await assertPressed(reading, 'neither')
  await yesterday(reading).press('Space')
  await expect(readingDay).toHaveValue(leapDay)
  await assertPressed(reading, 'yesterday')
  await expect(yesterday(reading)).toBeFocused()
  await readingDay.fill(firstOfMarch)
  await assertPressed(reading, 'today')
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  await expect(habitDay).toHaveValue(firstOfMarch)
  await assertPressed(habits, 'today')
  await expect(habits.getByRole('button', { name: 'Следующий день', exact: true })).toBeDisabled()
  expect(writes).toEqual([])
})

test('keeps the Moscow day and unsaved reading draft when switching trackers', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const title = `Атлас ${crypto.randomUUID().slice(0, 8)}`
  const author = 'Тестовый автор'
  const label = `${title} · ${author}`
  const day = '1973-05-04'
  const otherDay = '1973-05-05'
  await page.goto('/?section=books')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const catalogue = page.getByRole('region', { name: 'Мои книги', exact: true })
  const form = page.getByRole('region', { name: 'Новая книга', exact: true })
  const journal = page.getByRole('region', { name: 'Записать чтение', exact: true })
  const date = journal.getByLabel('День чтения по Москве', { exact: true })
  const book = journal.getByLabel('Книга', { exact: true })
  const pages = journal.getByLabel('Прочитано страниц', { exact: true })
  await form.getByLabel('Название', { exact: true }).fill(title)
  await form.getByLabel('Автор', { exact: true }).fill(author)
  await form.getByRole('button', { name: 'Добавить книгу', exact: true }).click()
  await expect(catalogue.getByText(title, { exact: true })).toBeVisible()
  await date.fill(day)
  await book.selectOption({ label })
  await pages.fill('17')

  // Another navigation test can already have saved pages on these dates.
  const readDay = async (target: string) => {
    const response = await page.request.get(`/api/reading?day=${target}`)
    expect(response.ok()).toBe(true)
    const { day, status, total_pages, entries } = await response.json()
    expect(day).toBe(target)
    return { status, totalPages: total_pages as number, entries }
  }
  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  const openHabits = page.getByRole('link', { name: 'Привычки', exact: true })
  const habitDay = page.getByLabel('День по Москве:', { exact: true })
  const reading = page.getByRole('region', { name: 'Чтение', exact: true })
  const returnToBooks = reading.getByRole('link', { name: 'Открыть книги', exact: true })
  for (const target of [day, otherDay]) {
    const before = await readDay(target)
    const status = before.status === 'done'
      ? `Выполнено · ${before.totalPages.toLocaleString('ru-RU')} стр.`
      : before.status === 'not_done' ? 'Не выполнено' : 'Нет записи'
    await openHabits.click()
    await expect(habitDay).toHaveValue(day)
    if (target !== day) await habitDay.fill(target)
    await expect(habitDay).toHaveValue(target)
    await expect(reading.getByRole('status')).toHaveText(status)
    await returnToBooks.click()
    await expect(date).toHaveValue(target)
    await expect(book.locator('option:checked')).toHaveText(label)
    await expect(pages).toHaveValue('17')
    await expect(journal.getByRole('button', { name: 'Записать страницы', exact: true })).toBeEnabled()
    expect(await readDay(target)).toEqual(before)
  }
  expect(writes).toEqual([])
})
