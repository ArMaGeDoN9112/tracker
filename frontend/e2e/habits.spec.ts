import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

async function openHabits(page: Page) {
  await page.goto('/')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Привычки', exact: true, level: 1 })).toBeVisible()
}

test('creates both habit types from navigation and reloads the list', async ({ page }) => {
  await openHabits(page)
  const unique = randomUUID().slice(0, 8)
  const checkName = `Зарядка ${unique}`
  const quantityName = `Чтение ${unique}`
  const name = page.getByLabel('Название', { exact: true })
  const kind = page.getByLabel('Как отслеживать')
  const add = page.getByRole('button', { name: 'Добавить привычку' })
  const habits = page.getByRole('region', { name: 'Мои привычки' })

  await expect(page.getByLabel('Единица измерения')).toHaveCount(0)
  await name.fill(checkName)
  await add.click()
  await expect(habits.getByText(checkName, { exact: true })).toBeVisible()
  await expect(habits.getByRole('listitem').filter({ hasText: checkName }).getByText('Отметка', { exact: true })).toBeVisible()

  await name.fill(quantityName)
  await kind.selectOption('quantity')
  await page.getByLabel('Единица измерения').fill('страницы')
  await page.getByLabel('Описание (необязательно)').fill('Тестовое описание')
  await add.click()
  const quantity = habits.getByRole('listitem').filter({ hasText: quantityName })
  await expect(quantity.getByText('Количество · страницы', { exact: true })).toBeVisible()
  await expect(quantity.getByText('Тестовое описание', { exact: true })).toBeVisible()

  await page.reload()
  await expect(habits.getByText(quantityName, { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Привычки', exact: true })).toHaveAttribute('aria-current', 'page')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('retries an unconfirmed save without creating a duplicate', async ({ page }) => {
  await openHabits(page)
  const habitName = `Прогулка ${randomUUID().slice(0, 8)}`
  const attempts: string[] = []
  await page.route('**/api/habits', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    attempts.push(route.request().postDataJSON().operation_id)
    if (attempts.length === 1) {
      const response = await route.fetch()
      expect(response.status()).toBe(200)
      return route.abort('failed')
    }
    return route.continue()
  })
  await page.getByLabel('Название', { exact: true }).fill(habitName)
  await page.getByRole('button', { name: 'Добавить привычку' }).click()
  await expect(page.getByText('Не удалось подтвердить сохранение.', { exact: false })).toBeVisible()
  await expect(page.getByLabel('Название', { exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Повторить сохранение' }).click()
  await expect(page.getByText('Привычка добавлена.', { exact: true })).toBeVisible()
  const items = page.getByRole('region', { name: 'Мои привычки' })
  await expect(items.getByText(habitName, { exact: true })).toHaveCount(1)
  expect(attempts).toEqual([attempts[0], attempts[0]])
})

async function addCheck(page: Page) {
  const name = `Ходьба ${randomUUID().slice(0, 8)}`
  await page.getByLabel('Название', { exact: true }).fill(name)
  await page.getByRole('button', { name: 'Добавить привычку' }).click()
  return page.getByRole('listitem').filter({ hasText: name })
}

test('marks today, distinguishes missing and not done, and reloads the saved status', async ({ page }) => {
  await openHabits(page)
  const habit = await addCheck(page)
  await expect(page.getByLabel('День по Москве:', { exact: true })).toBeVisible()
  await expect(habit.getByRole('status')).toHaveText('Нет записи')
  await habit.getByRole('button', { name: 'Не выполнено', exact: true }).click()
  await expect(habit.getByRole('status')).toHaveText('Не выполнено')
  const done = habit.getByRole('button', { name: 'Выполнено', exact: true })
  await done.click()
  await expect(habit.getByRole('status')).toHaveText('Выполнено')
  await expect(done).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(habit.getByRole('status')).toHaveText('Выполнено')
  await expect(done).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('replays the exact original mark after losing the save response', async ({ page }) => {
  await openHabits(page)
  const habit = await addCheck(page)
  const attempts: unknown[] = []
  await page.route(/\/api\/habits\/[^/]+\/marks$/, async route => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length === 1) {
      const response = await route.fetch()
      expect(response.status()).toBe(200)
      return route.abort('failed')
    }
    const response = await route.fetch()
    expect(await response.json()).toMatchObject({ replayed: true, revision: 1 })
    return route.fulfill({ response })
  })
  const done = habit.getByRole('button', { name: 'Выполнено', exact: true })
  await done.click()
  await expect(page.getByRole('alert')).toHaveText('Не удалось подтвердить отметку. Повторите сохранение.')
  await expect(done).toBeDisabled()
  const previous = page.getByRole('button', { name: 'Предыдущий день', exact: true })
  await expect(previous).toBeDisabled()
  await page.getByRole('button', { name: 'Повторить отметку' }).click()
  await expect(habit.getByRole('status')).toHaveText('Выполнено')
  await expect(previous).toBeEnabled()
  expect(attempts).toEqual([attempts[0], attempts[0]])
})

test('refreshes current marks rather than silently overwriting a conflicting save', async ({ page }) => {
  await openHabits(page)
  const habit = await addCheck(page)
  let raced = false
  await page.route(/\/api\/habits\/[^/]+\/marks$/, async route => {
    if (!raced) {
      raced = true
      const concurrent = await route.fetch({ postData: {
        ...route.request().postDataJSON(), operation_id: randomUUID(), status: 'not_done',
      } })
      expect(concurrent.status()).toBe(200)
    }
    return route.continue()
  })
  await habit.getByRole('button', { name: 'Выполнено', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Отметка уже изменилась')
  await expect(habit.getByRole('status')).toHaveText('Не выполнено')
  await habit.getByRole('button', { name: 'Выполнено', exact: true }).click()
  await expect(habit.getByRole('status')).toHaveText('Выполнено')
})

test('steps between adjacent habit days without writing or going beyond supported bounds', async ({ page }, testInfo) => {
  await openHabits(page)
  const day = page.getByLabel('День по Москве:', { exact: true })
  const previous = page.getByRole('button', { name: 'Предыдущий день', exact: true })
  const next = page.getByRole('button', { name: 'Следующий день', exact: true })
  await expect(previous).toBeEnabled()
  const today = await day.inputValue()
  await expect(next).toBeDisabled()
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && request.method() !== 'GET') writes.push(path)
  })

  await day.fill('2004-01-01')
  const lastYear = page.waitForRequest(request => {
    const url = new URL(request.url())
    return url.pathname === '/api/habits/marks' && url.searchParams.get('day') === '2003-12-31'
  })
  if (testInfo.project.name === 'phone') await previous.tap()
  else await previous.press('Enter')
  await lastYear
  await expect(day).toHaveValue('2003-12-31')
  await next.click()
  await expect(day).toHaveValue('2004-01-01')

  await day.fill('0001-01-01')
  await expect(previous).toBeDisabled()
  await next.click()
  await expect(day).toHaveValue('0001-01-02')
  await page.getByRole('button', { name: 'Вчера', exact: true }).click()
  await next.click()
  await expect(day).toHaveValue(today)
  await expect(next).toBeDisabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(writes).toEqual([])
})

test('switches between Moscow dates without leaking marks across days', async ({ page }) => {
  await openHabits(page)
  const habit = await addCheck(page)
  const day = page.getByLabel('День по Москве:', { exact: true })
  const done = habit.getByRole('button', { name: 'Выполнено', exact: true })
  await expect(done).toBeEnabled()
  const today = await day.inputValue()
  const earlier = (days: number) => {
    const date = new Date(`${today}T12:00:00Z`)
    date.setUTCDate(date.getUTCDate() - days)
    return date.toISOString().slice(0, 10)
  }
  await done.click()
  await expect(habit.getByRole('status')).toHaveText('Выполнено')
  const yesterdayRequest = page.waitForRequest(request => new URL(request.url()).searchParams.get('day') === earlier(1)
    && new URL(request.url()).pathname === '/api/habits/marks')
  await page.getByRole('button', { name: 'Вчера', exact: true }).click()
  await yesterdayRequest
  await expect(day).toHaveValue(earlier(1))
  await expect(habit.getByText('В этот день привычки ещё не было.')).toBeVisible()
  await expect(done).toHaveCount(0)

  const historicalRequest = page.waitForRequest(request => new URL(request.url()).searchParams.get('day') === earlier(5)
    && new URL(request.url()).pathname === '/api/habits/marks')
  await day.fill(earlier(5))
  await historicalRequest
  await expect(day).toHaveValue(earlier(5))
  await page.getByRole('button', { name: 'Обновить', exact: true }).click()
  await expect(day).toHaveValue(earlier(5))

  await page.getByRole('button', { name: 'Сегодня', exact: true }).click()
  await expect(day).toHaveValue(today)
  await expect(done).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('clears a mistaken mark to no record and can mark the day again', async ({ page }) => {
  await openHabits(page)
  const habit = await addCheck(page)
  const done = habit.getByRole('button', { name: 'Выполнено', exact: true })
  const clear = habit.getByRole('button', { name: 'Снять отметку', exact: true })
  await expect(clear).toHaveCount(0)
  await done.click()
  await expect(habit.getByRole('status')).toHaveText('Выполнено')
  await clear.click()
  await expect(habit.getByRole('status')).toHaveText('Нет записи')
  await expect(clear).toHaveCount(0)
  await page.reload()
  await expect(habit.getByRole('status')).toHaveText('Нет записи')
  const skipped = habit.getByRole('button', { name: 'Не выполнено', exact: true })
  await skipped.click()
  await expect(skipped).toHaveAttribute('aria-pressed', 'true')
  await expect(habit.getByRole('status')).toHaveText('Не выполнено')
})

async function addQuantityHabit(page: Page) {
  const name = `Чтение ${randomUUID().slice(0, 8)}`
  await page.getByLabel('Название', { exact: true }).fill(name)
  await page.getByLabel('Как отслеживать').selectOption('quantity')
  await page.getByLabel('Единица измерения').fill('страниц')
  await page.getByRole('button', { name: 'Добавить привычку' }).click()
  return page.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
}

test('logs multiple amounts, shows their exact sum, and keeps days separate', async ({ page }) => {
  await openHabits(page)
  const habit = await addQuantityHabit(page)
  const amount = habit.getByLabel('Количество (страниц)', { exact: true })
  const save = habit.getByRole('button', { name: 'Записать количество' })
  await expect(habit.getByRole('status')).toHaveText('Нет записей')
  await expect(amount).toHaveAttribute('inputmode', 'decimal')
  await amount.fill('0,1')
  await save.click()
  await expect(habit.getByRole('status')).toHaveText('За день: 0,10 страниц')
  await amount.fill('0.20')
  await save.click()
  await expect(habit.getByRole('status')).toHaveText('За день: 0,30 страниц')
  await habit.getByText('Записи за день (2)', { exact: true }).click()
  await expect(habit.getByText('0,20 страниц', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Вчера', exact: true }).click()
  await expect(habit.getByText('В этот день привычки ещё не было.')).toBeVisible()
  await expect(amount).toHaveCount(0)
  await page.getByRole('button', { name: 'Сегодня', exact: true }).click()
  await expect(habit.getByRole('status')).toHaveText('За день: 0,30 страниц')
  await page.reload()
  await expect(habit.getByRole('status')).toHaveText('За день: 0,30 страниц')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('keeps the quantity total visible and opens compact details from the keyboard', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await openHabits(page)
  const habit = await addQuantityHabit(page)
  const amount = habit.getByLabel('Количество (страниц)', { exact: true })
  const total = habit.getByRole('status')
  const details = habit.getByText('Записи за день (1)', { exact: true })
  const records = habit.getByRole('list', { name: 'Количественные записи за день', exact: true })
  await expect(total).toHaveText('Нет записей')
  await expect(details).toHaveCount(0)
  await amount.fill('12')
  await habit.getByRole('button', { name: 'Записать количество' }).click()
  await expect(total).toHaveText('За день: 12,00 страниц')

  await expect(details).toBeVisible()
  expect((await details.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await expect(records).toBeHidden()
  await details.focus()
  await details.press('Enter')
  await expect(records).toBeVisible()
  await expect(details).toBeFocused()
  await details.press('Space')
  await expect(records).toBeHidden()
  await expect(total).toHaveText('За день: 12,00 страниц')

  await details.press('Enter')
  await page.keyboard.press('Tab')
  const edit = records.getByRole('button', { name: 'Исправить запись: 12,00 страниц', exact: true })
  await expect(edit).toBeFocused()
  await page.keyboard.press('Enter')
  await records.getByLabel('Исправленное количество (страниц)', { exact: true }).fill('9,5')
  await records.getByRole('button', { name: 'Сохранить исправление', exact: true }).press('Enter')
  await expect(total).toHaveText('За день: 9,50 страниц')
  await expect(details).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.reload()
  await expect(total).toHaveText('За день: 9,50 страниц')
  await expect(records).toBeHidden()
})

test('returns keyboard focus to the same quantity record after cancelling an edit', async ({ page }) => {
  await openHabits(page)
  const habit = await addQuantityHabit(page)
  const amount = habit.getByLabel('Количество (страниц)', { exact: true })
  const total = habit.getByRole('status')
  const save = habit.getByRole('button', { name: 'Записать количество', exact: true })
  for (const [value, sum] of [['1,25', '1,25'], ['2,50', '3,75']] as const) {
    await amount.fill(value)
    await save.click()
    await expect(total).toHaveText(`За день: ${sum} страниц`)
  }
  let writes = 0
  page.on('request', request => {
    if (new URL(request.url()).pathname.includes('/quantities') && request.method() !== 'GET') writes++
  })
  const records = habit.getByRole('list', { name: 'Количественные записи за день', exact: true })
  await habit.getByText('Записи за день (2)', { exact: true }).press('Enter')
  const rows = records.getByRole('listitem')
  const edit = rows.nth(1).getByRole('button', { name: /^Исправить запись:/ })
  const original = await rows.nth(1).locator('span').innerText()
  const draft = records.getByLabel('Исправленное количество (страниц)', { exact: true })
  const cancel = records.getByRole('button', { name: 'Отмена', exact: true })
  await edit.press('Enter')
  await draft.fill('9,9')
  await cancel.press('Space')
  await expect(edit).toBeFocused()
  await expect(records).toBeVisible()
  await expect(rows).toHaveCount(2)
  await expect(total).toHaveText('За день: 3,75 страниц')

  await page.keyboard.press('Enter')
  await expect(draft).toHaveValue(original.split(' ')[0])
  await cancel.press('Enter')
  await expect(edit).toBeFocused()
  expect(writes).toBe(0)
})

test('returns keyboard focus to the same duplicate quantity after cancelling deletion', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await openHabits(page)
  const habit = await addQuantityHabit(page)
  const amount = habit.getByLabel('Количество (страниц)', { exact: true })
  const total = habit.getByRole('status')
  const save = habit.getByRole('button', { name: 'Записать количество', exact: true })
  for (const sum of ['2,50', '5,00']) {
    await amount.fill('2,50')
    await save.click()
    await expect(total).toHaveText(`За день: ${sum} страниц`)
  }
  await amount.fill('7,25')
  const date = page.getByLabel('День по Москве:', { exact: true })
  const selected = await date.inputValue()
  const records = habit.getByRole('list', { name: 'Количественные записи за день', exact: true })
  await habit.getByText('Записи за день (2)', { exact: true }).press('Enter')
  const rows = records.getByRole('listitem')
  const remove = (index: number) => rows.nth(index).getByRole('button', {
    name: 'Удалить запись: 2,50 страниц', exact: true,
  })
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/habits') && request.method() !== 'GET') writes.push(path)
  })
  await expect(remove(0)).toBeVisible()
  await expect(remove(1)).toBeVisible()
  await remove(1).press('Enter')
  for (const key of ['Space', 'Enter']) {
    const confirmation = rows.nth(1).getByRole('group', { name: 'Подтверждение удаления', exact: true })
    const cancel = confirmation.getByRole('button', { name: 'Отмена', exact: true })
    await expect(cancel).toBeFocused()
    await expect(remove(0)).toBeVisible()
    await page.keyboard.press(key)
    await expect(confirmation).toHaveCount(0)
    await expect(remove(1)).toBeFocused()
    await expect(records).toBeVisible()
    await expect(rows).toHaveCount(2)
    if (key === 'Space') await page.keyboard.press('Enter')
  }
  await expect(total).toHaveText('За день: 5,00 страниц')
  await expect(amount).toHaveValue('7,25')
  await expect(date).toHaveValue(selected)
  expect(writes).toEqual([])
})

test('retries an unconfirmed quantity in its original unit without counting it twice', async ({ page }) => {
  await openHabits(page)
  const habit = await addQuantityHabit(page)
  const date = page.getByLabel('День по Москве:', { exact: true })
  const selected = await date.inputValue()
  const attempts: { habitId: string; body: { operation_id: string; day: string; amount: string } }[] = []
  let savedId = ''
  await page.route(/\/api\/habits\/[^/]+\/quantities$/, async route => {
    const request = route.request()
    const habitId = new URL(request.url()).pathname.split('/')[3]
    expect(request.method()).toBe('POST')
    attempts.push({ habitId, body: request.postDataJSON() })
    const response = await route.fetch()
    expect(response.status()).toBe(200)
    const receipt = await response.json()
    if (attempts.length === 1) {
      expect(receipt).toMatchObject({ replayed: false, result_id: expect.any(String) })
      savedId = receipt.result_id
      return route.abort('failed')
    }
    expect(receipt).toMatchObject({ replayed: true, result_id: savedId })
    return route.fulfill({ response })
  })
  const amount = habit.getByLabel('Количество (страниц)', { exact: true })
  await amount.fill('12')
  await habit.getByRole('button', { name: 'Записать количество' }).click()
  await expect(habit.getByRole('alert')).toHaveText('Не удалось подтвердить количество. Повторите сохранение.')
  await expect(amount).toHaveValue('12')
  await expect(page.getByRole('button', { name: 'Вчера', exact: true })).toBeDisabled()
  const filter = page.getByLabel('Тип привычки', { exact: true })
  await expect(filter).toBeDisabled()

  const expectSavedQuantity = async () => {
    const response = await page.request.get('/api/habits/quantities', { params: { day: selected } })
    expect(response.ok()).toBe(true)
    const daily = await response.json()
    const habitId = attempts[0].habitId
    expect(daily.day).toBe(selected)
    expect(daily.quantities.filter((row: { habit_id: string }) => row.habit_id === habitId))
      .toMatchObject([{ id: savedId, habit_id: habitId, unit: 'страниц', amount: '12.00' }])
    expect(daily.totals.filter((row: { habit_id: string }) => row.habit_id === habitId))
      .toEqual([{ habit_id: habitId, unit: 'страниц', amount: '12.00' }])
  }

  expect(attempts).toHaveLength(1)
  expect(attempts[0].body).toMatchObject({ operation_id: expect.any(String), day: selected, amount: '12' })
  await expectSavedQuantity()
  await habit.getByRole('button', { name: 'Повторить запись количества' }).click()
  await expect(filter).toBeEnabled()
  await expect(date).toHaveValue(selected)
  await expect(habit.getByRole('status')).toHaveText('За день: 12,00 страниц')
  await habit.getByText('Записи за день (1)', { exact: true }).click()
  await expect(habit.getByRole('button', { name: 'Исправить запись: 12,00 страниц', exact: true })).toBeVisible()
  expect(attempts).toEqual([attempts[0], attempts[0]])
  await expectSavedQuantity()
})

test('edits one amount and updates the daily total without adding an event', async ({ page }) => {
  await openHabits(page)
  const habit = await addQuantityHabit(page)
  await habit.getByLabel('Количество (страниц)', { exact: true }).fill('12')
  await habit.getByRole('button', { name: 'Записать количество' }).click()
  await expect(habit.getByRole('status')).toHaveText('За день: 12,00 страниц')
  await habit.getByText('Записи за день (1)', { exact: true }).click()
  await habit.getByRole('button', { name: 'Исправить запись: 12,00 страниц' }).click()
  const edited = habit.getByLabel('Исправленное количество (страниц)', { exact: true })
  await expect(edited).toHaveValue('12,00')
  await edited.fill('9,5')
  await habit.getByRole('button', { name: 'Сохранить исправление' }).click()
  await expect(habit.getByRole('status')).toHaveText('За день: 9,50 страниц')
  await expect(habit.getByText('Записи за день (1)', { exact: true })).toBeVisible()
  await page.reload()
  await expect(habit.getByRole('status')).toHaveText('За день: 9,50 страниц')
})

test('confirms deletion before removing a quantity from the day', async ({ page }) => {
  await openHabits(page)
  const habit = await addQuantityHabit(page)
  const amount = habit.getByLabel('Количество (страниц)', { exact: true })
  const save = habit.getByRole('button', { name: 'Записать количество' })
  await amount.fill('12')
  await save.click()
  await expect(habit.getByRole('status')).toHaveText('За день: 12,00 страниц')
  await habit.getByText('Записи за день (1)', { exact: true }).click()
  const remove = habit.getByRole('button', { name: 'Удалить запись: 12,00 страниц', exact: true })
  await remove.click()
  await habit.getByRole('button', { name: 'Отмена', exact: true }).click()
  await expect(habit.getByRole('status')).toHaveText('За день: 12,00 страниц')
  await remove.click()
  await habit.getByRole('group', { name: 'Подтверждение удаления' }).getByRole('button', { name: 'Удалить запись', exact: true }).click()
  await expect(habit.getByRole('status')).toHaveText('Нет записей')
  await page.reload()
  await expect(habit.getByRole('status')).toHaveText('Нет записей')
})

test('saves a habit mark during a summary outage and retries the same period', async ({ page }) => {
  await openHabits(page)
  const habit = await addCheck(page)
  await expect(habit.getByRole('status')).toHaveText('Нет записи')
  const name = await habit.locator('strong').innerText()
  const dayPicker = page.getByLabel('День по Москве:', { exact: true })
  const day = await dayPicker.inputValue()
  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const results = summary.getByRole('list', { name: 'Итоги по привычкам' })
  const row = results.getByRole('listitem').filter({ hasText: name })
  const month = summary.getByRole('button', { name: '30 дней', exact: true })
  const calendar = summary.getByRole('button', { name: 'Календарь', exact: true })
  const done = habit.getByRole('button', { name: 'Выполнено', exact: true })
  const queries: { end: string | null; days: string | null }[] = []
  const markDays: string[] = []
  let monthlyOutage = true
  page.on('request', request => {
    if (request.method() === 'POST' && /\/api\/habits\/[^/]+\/marks$/.test(new URL(request.url()).pathname)) {
      markDays.push(request.postDataJSON().day)
    }
  })
  await page.route(/\/api\/habits\/summary\?/, route => {
    const { searchParams } = new URL(route.request().url())
    const query = { end: searchParams.get('end'), days: searchParams.get('days') }
    queries.push(query)
    if (monthlyOutage && query.days === '30') return route.fulfill({ status: 503, json: {} })
    return route.continue()
  })

  await summary.getByRole('button', { name: 'Сводка привычек', exact: true }).click()
  await expect(row.getByText('Выполнено: 0', { exact: true })).toBeVisible()
  await month.click()
  await calendar.click()
  await expect(summary.getByRole('alert')).toHaveText('Не удалось загрузить сводку.')
  await expect(results).toHaveCount(0)
  await expect(done).toBeEnabled()

  // Saving normally refreshes the summary. Keep that request unavailable too,
  // so recovery below exercises the retry button rather than the automatic refresh.
  const failedRefresh = page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname === '/api/habits/summary' && url.searchParams.get('days') === '30' && response.status() === 503
  })
  await done.click()
  await expect(habit.getByRole('status')).toHaveText('Выполнено')
  await failedRefresh
  await expect(summary.getByRole('alert')).toHaveText('Не удалось загрузить сводку.')
  await expect(results).toHaveCount(0)
  expect(markDays).toEqual([day])

  monthlyOutage = false
  await summary.getByRole('button', { name: 'Повторить загрузку сводки', exact: true }).click()
  await expect(row.getByText('Выполнено: 1', { exact: true })).toBeVisible()
  await expect(summary.getByRole('alert')).toHaveCount(0)
  await expect(dayPicker).toHaveValue(day)
  await expect(month).toHaveAttribute('aria-pressed', 'true')
  await expect(calendar).toHaveAttribute('aria-pressed', 'true')
  await expect(done).toHaveAttribute('aria-pressed', 'true')
  await row.getByText('По дням', { exact: true }).click()
  await expect(row.getByRole('list', { name: `Календарь: ${name}` }).getByRole('listitem')).toHaveCount(30)
  expect(queries).toEqual([{ end: day, days: '7' }, ...Array.from({ length: 3 }, () => ({ end: day, days: '30' }))])
  expect(markDays).toEqual([day])
})

test('shows separate habit summary states and refreshes the selected period after a mark', async ({ page }) => {
  await openHabits(page)
  const habit = await addCheck(page)
  const name = await habit.locator('strong').innerText()
  const daily = page.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem').filter({ hasText: name })
  await daily.getByRole('button', { name: 'Не выполнено', exact: true }).click()
  await expect(daily.getByRole('status')).toHaveText('Не выполнено')
  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const summaryRow = summary.getByRole('list', { name: 'Итоги по привычкам' }).getByRole('listitem').filter({ hasText: name })
  await summary.getByRole('button', { name: 'Сводка привычек' }).click()
  await expect(summary.getByRole('button', { name: '7 дней' })).toHaveAttribute('aria-pressed', 'true')
  await expect(summaryRow.getByText('Выполнено: 0', { exact: true })).toBeVisible()
  await expect(summaryRow.getByText('Не выполнено: 1', { exact: true })).toBeVisible()
  await expect(summaryRow.getByText('Нет записи: 0', { exact: true })).toBeVisible()
  await summaryRow.getByText('По дням', { exact: true }).click()
  await expect(summaryRow.getByRole('list', { name: `Дни: ${name}` }).getByText('Не выполнено', { exact: true })).toBeVisible()
  const month = page.waitForRequest(request => new URL(request.url()).pathname === '/api/habits/summary'
    && new URL(request.url()).searchParams.get('days') === '30')
  await summary.getByRole('button', { name: '30 дней' }).click()
  await month
  await expect(summaryRow.getByText('Не выполнено: 1', { exact: true })).toBeVisible()

  await daily.getByRole('button', { name: 'Снять отметку', exact: true }).click()
  await expect(summaryRow.getByText('Не выполнено: 0', { exact: true })).toBeVisible()
  await expect(summaryRow.getByText('Нет записи: 1', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Вчера', exact: true }).click()
  await expect(summary.getByText('Период по Москве:', { exact: false })).toBeVisible()
  await expect(summaryRow).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('shows exact quantity totals in the period and does not substitute zero after deletion', async ({ page }) => {
  await openHabits(page)
  const habit = await addQuantityHabit(page)
  const name = await habit.locator('strong').innerText()
  const day = page.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem').filter({ hasText: name })
  const amount = day.getByLabel('Количество (страниц)', { exact: true })
  const save = day.getByRole('button', { name: 'Записать количество' })
  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const row = summary.getByRole('list', { name: 'Итоги по привычкам' }).getByRole('listitem').filter({ hasText: name })
  const empty = row.getByText('За период нет количественных записей.', { exact: true })
  await summary.getByRole('button', { name: 'Сводка привычек' }).click()
  await expect(empty).toBeVisible()

  await amount.fill('1,10')
  await save.click()
  await expect(row.getByText('За период: 1,10 страниц', { exact: true })).toBeVisible()
  await amount.fill('2,20')
  await save.click()
  await expect(row.getByText('За период: 3,30 страниц', { exact: true })).toBeVisible()
  await summary.getByRole('button', { name: '30 дней', exact: true }).click()
  await expect(row.getByText('За период: 3,30 страниц', { exact: true })).toBeVisible()

  await day.getByText('Записи за день (2)', { exact: true }).click()
  await day.getByRole('button', { name: 'Исправить запись: 1,10 страниц', exact: true }).click()
  await day.getByLabel('Исправленное количество (страниц)').fill('1,15')
  await day.getByRole('button', { name: 'Сохранить исправление' }).click()
  await expect(row.getByText('За период: 3,35 страниц', { exact: true })).toBeVisible()

  for (const [value, remaining] of [['1,15', 'За период: 2,20 страниц'], ['2,20', 'За период нет количественных записей.']]) {
    const remove = day.getByRole('button', { name: `Удалить запись: ${value} страниц`, exact: true })
    if (!await remove.isVisible()) await day.getByText(/^Записи за день/).click()
    await remove.click()
    await day.getByRole('group', { name: 'Подтверждение удаления' }).getByRole('button', { name: 'Удалить запись', exact: true }).click()
    await expect(row.getByText(remaining, { exact: true })).toBeVisible()
  }
  await expect(empty).toBeVisible()
  await expect(row.getByText('Выполнено: 0', { exact: true })).toBeVisible()
})

test('keeps habit summary counts and daily input with a previous API response', async ({ page }) => {
  await openHabits(page)
  const habit = await addQuantityHabit(page)
  const name = await habit.locator('strong').innerText()
  const day = page.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem').filter({ hasText: name })
  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const row = summary.getByRole('list', { name: 'Итоги по привычкам' }).getByRole('listitem').filter({ hasText: name })

  await page.route('**/api/habits/summary?*', async route => {
    const response = await route.fetch()
    const json = await response.json()
    for (const item of json.habits) delete item.quantity_totals
    await route.fulfill({ response, json })
  })

  await summary.getByRole('button', { name: 'Сводка привычек' }).click()
  await expect(row.getByText('Выполнено: 0', { exact: true })).toBeVisible()
  await expect(row.getByText('Нет записи: 1', { exact: true })).toBeVisible()
  await row.getByText('По дням', { exact: true }).click()
  await expect(row.getByRole('button', { name: /^Открыть день привычки/ })).toBeEnabled()
  await expect(row.getByText(/^За период/)).toHaveCount(0)

  await day.getByLabel('Количество (страниц)', { exact: true }).fill('1,25')
  await day.getByRole('button', { name: 'Записать количество' }).click()
  await expect(row.getByText('Выполнено: 1', { exact: true })).toBeVisible()
  await expect(row.getByText('Нет записи: 0', { exact: true })).toBeVisible()
  await expect(row.getByText(/^За период/)).toHaveCount(0)
})

test('opens a Moscow day from the habit summary without writing or dropping a pending mark', async ({ page }, testInfo) => {
  await openHabits(page)
  const habit = await addCheck(page)
  const name = await habit.locator('strong').innerText()
  const daily = page.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem').filter({ hasText: name })
  const dayPicker = page.getByLabel('День по Москве:', { exact: true })
  const startDay = await dayPicker.inputValue()
  const previous = new Date(`${startDay}T12:00:00Z`)
  previous.setUTCDate(previous.getUTCDate() - 1)
  const historicalDay = previous.toISOString().slice(0, 10)
  const displayDay = historicalDay.split('-').reverse().join('.')
  previous.setUTCDate(previous.getUTCDate() - 5)
  const start = previous.toISOString().slice(0, 10)
  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const toggle = summary.getByRole('button', { name: 'Сводка привычек' })
  const date = summary.getByRole('button', { name: `Открыть день привычки ${displayDay}` })

  // Seed the summary response only: a just-created habit has no previous-day rows.
  await page.route('**/api/habits/summary?*', route => route.fulfill({ json: {
    start, end: startDay, habits: [{
      habit_id: 'summary-fixture', name, kind: 'check', done: 0, not_done: 0, no_record: 1, quantity_totals: [],
      days: [{ day: historicalDay, status: 'no_record' }],
    }],
  } }))
  await toggle.click()
  await summary.getByText('По дням', { exact: true }).click()
  await expect(date).toBeEnabled()
  await expect(date.locator('time')).toHaveAttribute('datetime', historicalDay)

  await page.route(/\/api\/habits\/[^/]+\/marks$/, route => route.abort('failed'), { times: 1 })
  await daily.getByRole('button', { name: 'Выполнено', exact: true }).click()
  const retry = page.getByRole('button', { name: 'Повторить отметку' })
  await expect(retry).toBeVisible()
  await expect(date).toBeDisabled()
  await date.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(dayPicker).not.toBeFocused()
  await expect(dayPicker).toHaveValue(startDay)
  await retry.click()
  await expect(daily.getByRole('status')).toHaveText('Выполнено')
  const details = summary.locator('details')
  if (await details.getAttribute('open') === null) await summary.getByText('По дням', { exact: true }).click()
  await expect(date).toBeEnabled()
  await expect(dayPicker).not.toBeFocused()

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && request.method() !== 'GET') writes.push(path)
  })
  const read = page.waitForRequest(request => {
    const url = new URL(request.url())
    return url.pathname === '/api/habits/marks' && url.searchParams.get('day') === historicalDay
  })
  if (testInfo.project.name === 'phone') await date.tap()
  else await date.press('Enter')
  await read
  await expect(dayPicker).toHaveValue(historicalDay)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(dayPicker).toBeFocused()
  await expect(daily.getByText('В этот день привычки ещё не было.', { exact: true })).toBeVisible()
  expect(writes).toEqual([])
})

test('schedules and cancels a pause, repeating the exact write if its reply was lost', async ({ page }) => {
  await openHabits(page)
  const name = `Пауза ${randomUUID().slice(0, 8)}`
  await page.getByLabel('Название', { exact: true }).fill(name)
  await page.getByRole('button', { name: 'Добавить привычку' }).click()
  const card = page.getByRole('listitem').filter({ hasText: name })
  await card.getByRole('button', { name: 'Выполнено', exact: true }).click()
  await expect(card.getByRole('status').getByText('Выполнено', { exact: true })).toBeVisible()
  await card.getByText('Управление привычкой', { exact: true }).click()
  await expect(card.getByText('завтра по Москве', { exact: false })).toBeVisible()
  const writes: unknown[] = []
  await page.route(/\/api\/habits\/[^/]+\/lifecycle$/, async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    writes.push(route.request().postDataJSON())
    if (writes.length === 1) {
      const response = await route.fetch()
      expect(response.status()).toBe(200)
      return route.abort('failed')
    }
    return route.continue()
  })
  await card.getByRole('button', { name: 'Поставить на паузу' }).click()
  const retry = page.getByRole('button', { name: 'Повторить изменение состояния' })
  await expect(retry).toBeVisible()
  await expect(page.getByLabel('День по Москве:', { exact: true })).toBeDisabled()
  await retry.click()
  await expect(card.getByText(/^Запланировано с .*: На паузе$/)).toBeVisible()
  expect(writes[1]).toEqual(writes[0])
  await expect(card.getByRole('button', { name: 'Не выполнено', exact: true })).toBeEnabled()
  await card.getByRole('button', { name: 'Отменить изменение' }).click()
  await expect(card.getByText(/^Запланировано с/)).toHaveCount(0)
  await expect(card.getByRole('status').getByText('Выполнено', { exact: true })).toBeVisible()
  await card.getByRole('button', { name: 'В архив', exact: true }).click()
  await expect(card.getByText(/^Запланировано с .*: В архиве$/)).toBeVisible()
})

test('keeps archive optional and hides new quantity entry on inactive days', async ({ page }) => {
  await openHabits(page)
  const check = await addCheck(page)
  await expect(check).toBeVisible()
  const name = `Архив ${randomUUID().slice(0, 8)}`
  await page.getByLabel('Название', { exact: true }).fill(name)
  await page.getByLabel('Как отслеживать').selectOption('quantity')
  await page.getByLabel('Единица измерения').fill('км')
  await page.getByRole('button', { name: 'Добавить привычку' }).click()
  const card = page.getByRole('listitem').filter({ hasText: name })
  await expect(card.getByRole('button', { name: 'Записать количество' })).toBeEnabled()
  const id = await page.evaluate(async name => {
    const habits: { id: string; name: string }[] = await (await fetch('/api/habits')).json()
    return habits.find(item => item.name === name)?.id
  }, name)
  expect(id).toBeTruthy()
  await page.route('**/api/habits/lifecycle?day=*', async route => {
    const response = await route.fetch()
    const info = await response.json()
    const habits = info.habits.map((entry: { habit_id: string }) =>
      entry.habit_id === id ? { ...entry, status: 'archived', today_status: 'archived', revision: 1 } : entry)
    await route.fulfill({ response, json: { ...info, habits } })
  })
  await page.getByRole('button', { name: 'Обновить', exact: true }).click()
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: /^Показать архив/ }).click()
  await expect(card.getByText('Состояние на выбранный день: В архиве')).toBeVisible()
  await page.getByLabel('Тип привычки', { exact: true }).selectOption('check')
  await expect(card).toBeVisible()
  await expect(card.getByRole('button', { name: 'Записать количество' })).toHaveCount(0)
  await card.getByText('Управление привычкой', { exact: true }).click()
  await expect(card.getByRole('button', { name: 'Возобновить' })).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('shows only the archive date effective on the selected day and does not invent a missing date', async ({ page }) => {
  await openHabits(page)
  const first = await addCheck(page)
  await expect(first).toBeVisible()
  const second = await addCheck(page)
  await expect(second).toBeVisible()
  const names = await Promise.all([first.locator('strong').innerText(), second.locator('strong').innerText()])
  let archiveDay = ''
  let failed = false
  let writes = 0
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/habits') && request.method() !== 'GET') writes++
  })
  const ids = await page.evaluate(async names => {
    const habits: { id: string; name: string }[] = await (await fetch('/api/habits')).json()
    return names.map(name => habits.find(habit => habit.name === name)?.id)
  }, names)
  expect(ids.every(Boolean)).toBe(true)
  await page.route('**/api/habits/lifecycle?day=*', async route => {
    if (failed) return route.fulfill({ status: 503, json: {} })
    const response = await route.fetch()
    const info = await response.json()
    archiveDay = info.today
    const habits = info.habits.map((entry: { habit_id: string; archived_since?: string | null }) => {
      if (!ids.includes(entry.habit_id)) return entry
      const { archived_since: _, ...rest } = entry
      const status = info.day === archiveDay ? 'archived' : 'active'
      const outcome = { ...rest, status, today_status: 'archived', revision: 1, scheduled: null }
      return entry.habit_id === ids[0] ? { ...outcome, archived_since: status === 'archived' ? archiveDay : null } : outcome
    })
    await route.fulfill({ response, json: { ...info, habits } })
  })
  const archive = page.getByRole('button', { name: /^Показать архив/ })
  await page.getByRole('button', { name: 'Обновить', exact: true }).click()
  await expect(archive).toBeVisible()
  await expect(first).toHaveCount(0)
  await archive.click()
  await expect(first.locator('time')).toHaveAttribute('datetime', archiveDay)
  await expect(first.locator('time')).toHaveText(archiveDay.split('-').reverse().join('.'))
  await expect(second.getByText('Состояние на выбранный день: В архиве')).toBeVisible()
  await expect(second.locator('time')).toHaveCount(0)

  await page.getByRole('button', { name: 'Вчера', exact: true }).click()
  await expect(first.getByText('Состояние на выбранный день: Активна')).toBeVisible()
  await expect(first.locator('time')).toHaveCount(0)
  await page.getByRole('button', { name: 'Сегодня', exact: true }).click()
  await expect(first.locator('time')).toBeVisible()

  failed = true
  await page.getByRole('button', { name: 'Обновить', exact: true }).click()
  await expect(page.getByText('Не удалось загрузить состояния привычек.')).toBeVisible()
  await expect(first.locator('time')).toHaveCount(0)
  failed = false
  await page.getByRole('button', { name: 'Повторить загрузку состояний' }).click()
  await expect(first.locator('time')).toHaveAttribute('datetime', archiveDay)
  expect(writes).toBe(0)
})

test('keeps ordinary entries available when the lifecycle status request fails', async ({ page }) => {
  const lifecycleRead = '**/api/habits/lifecycle?day=*'
  await page.route(lifecycleRead, route => route.fulfill({ status: 503, json: {} }))
  await openHabits(page)
  const suffix = randomUUID().slice(0, 8)
  const checkName = `Частичный сбой: отметка ${suffix}`
  const quantityName = `Частичный сбой: количество ${suffix}`
  const name = page.getByLabel('Название', { exact: true })
  const add = page.getByRole('button', { name: 'Добавить привычку' })
  const scope = page.getByRole('list', { name: 'Список привычек на день' })
  await name.fill(checkName)
  await add.click()
  const check = scope.getByRole('listitem').filter({ hasText: checkName })
  await expect(check).toBeVisible()
  await name.fill(quantityName)
  await page.getByLabel('Как отслеживать').selectOption('quantity')
  await page.getByLabel('Единица измерения').fill('км')
  await add.click()
  const quantity = scope.getByRole('listitem').filter({ hasText: quantityName })
  await expect(quantity).toBeVisible()
  await expect(page.getByText('Не удалось загрузить состояния привычек.')).toBeVisible()
  await expect(scope.getByText('Управление привычкой', { exact: true })).toHaveCount(0)
  await check.getByRole('button', { name: 'Выполнено', exact: true }).click()
  await quantity.getByLabel('Количество (км)').fill('1,5')
  await quantity.getByRole('button', { name: 'Записать количество' }).click()
  await expect(check.getByRole('status').getByText('Выполнено', { exact: true })).toBeVisible()
  await expect(quantity.getByRole('status')).toContainText('За день: 1,50 км')
  await page.reload()
  await expect(check.getByRole('status').getByText('Выполнено', { exact: true })).toBeVisible()
  await expect(quantity.getByRole('status')).toContainText('За день: 1,50 км')
  await page.unroute(lifecycleRead)
  await page.getByRole('button', { name: 'Повторить загрузку состояний' }).click()
  await expect(check.getByText('Управление привычкой', { exact: true })).toBeVisible()
})

test('cancels card changes and retries a saved edit without changing quantity history', async ({ page }) => {
  await openHabits(page)
  const quantity = await addQuantityHabit(page)
  const original = await quantity.locator('strong').innerText()
  const renamed = `${original} (новое имя)`
  const list = page.getByRole('list', { name: 'Список привычек на день' })
  const card = (name: string) => list.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  const editor = page.getByRole('form', { name: 'Редактирование карточки привычки' })
  const name = editor.getByLabel('Название привычки', { exact: true })
  const description = editor.getByLabel('Описание привычки (необязательно)', { exact: true })
  await quantity.getByLabel('Количество (страниц)', { exact: true }).fill('3,25')
  await quantity.getByRole('button', { name: 'Записать количество' }).click()
  await expect(quantity.getByRole('status')).toHaveText('За день: 3,25 страниц')

  const bodies: string[] = []
  await page.route('**/api/habits/*/metadata', async route => {
    bodies.push(route.request().postData() ?? '')
    if (bodies.length === 1) {
      expect((await route.fetch()).status()).toBe(200)
      return route.abort('failed')
    }
    return route.continue()
  })
  const edit = card(original).getByRole('button', { name: `Изменить карточку: ${original}`, exact: true })
  await edit.click()
  await expect(name).toBeFocused()
  await name.fill('Несохранённое имя')
  await editor.getByRole('button', { name: 'Отменить правку' }).click()
  await expect(editor).toHaveCount(0)
  expect(bodies).toEqual([])
  await edit.click()
  await expect(name).toHaveValue(original)
  await expect(editor.getByLabel('Как отслеживать')).toHaveCount(0)
  await expect(editor.getByLabel('Единица измерения')).toHaveCount(0)
  await name.fill(renamed)
  await description.fill('Описание после редактирования')
  await editor.getByRole('button', { name: 'Сохранить карточку' }).click()
  await expect(editor.getByRole('alert')).toContainText('Не удалось подтвердить')
  await expect(name).toBeDisabled()
  await expect(editor.getByRole('button', { name: 'Отменить правку' })).toBeDisabled()
  await editor.getByRole('button', { name: 'Повторить правку привычки' }).click()
  await expect(page.getByText('Карточка привычки сохранена.', { exact: true })).toBeVisible()
  expect(bodies).toEqual([bodies[0], bodies[0]])
  expect(Object.keys(JSON.parse(bodies[0])).sort()).toEqual(['description', 'expected_revision', 'name', 'operation_id'])
  await expect(card(renamed).getByText('Описание после редактирования', { exact: true })).toBeVisible()
  await expect(card(renamed).getByText('Количество · страниц', { exact: true })).toBeVisible()
  await expect(card(renamed).getByRole('status')).toHaveText('За день: 3,25 страниц')
  await page.reload()
  await expect(card(renamed).getByRole('status')).toHaveText('За день: 3,25 страниц')
  await expect(card(renamed).getByText('Описание после редактирования', { exact: true })).toBeVisible()
})

test('keeps the summary open with separate period totals after renaming to an existing name', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await openHabits(page)
  const target = await addQuantityHabit(page)
  const original = await target.locator('strong').innerText()
  const other = await addQuantityHabit(page)
  const shared = await other.locator('strong').innerText()
  for (const [card, value, total] of [[target, '1,10', '1,10'], [target, '2,20', '3,30'], [other, '9', '9,00']] as const) {
    await card.getByLabel('Количество (страниц)', { exact: true }).fill(value)
    await card.getByRole('button', { name: 'Записать количество', exact: true }).click()
    await expect(card.getByRole('status')).toHaveText(`За день: ${total} страниц`)
  }

  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const list = summary.getByRole('list', { name: 'Итоги по привычкам' })
  const row = (name: string) => list.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  const date = page.getByLabel('День по Москве:', { exact: true })
  const selected = await date.inputValue()
  await summary.getByRole('button', { name: 'Сводка привычек', exact: true }).click()
  const month = summary.getByRole('button', { name: '30 дней', exact: true })
  await month.click()
  await expect(row(original).getByText('За период: 3,30 страниц', { exact: true })).toBeVisible()
  await expect(row(shared).getByText('За период: 9,00 страниц', { exact: true })).toBeVisible()
  const toggle = summary.getByRole('button', { name: 'Сводка привычек', exact: true })
  const search = summary.getByRole('searchbox', { name: 'Поиск по названию в сводке', exact: true })
  await search.fill('Чтение')

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/habits') && request.method() !== 'GET') writes.push(`${request.method()} ${path}`)
  })
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route(/\/api\/habits(?:$|\/summary\?)/, async route => {
    if (route.request().method() === 'GET') await gate
    await route.continue()
  })
  try {
    await target.getByRole('button', { name: `Изменить карточку: ${original}`, exact: true }).click()
    const editor = page.getByRole('form', { name: 'Редактирование карточки привычки' })
    await editor.getByLabel('Название привычки', { exact: true }).fill(shared)
    await editor.getByRole('button', { name: 'Сохранить карточку', exact: true }).click()
    await expect(page.getByText('Карточка привычки сохранена.', { exact: true })).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(month).toHaveAttribute('aria-pressed', 'true')
    await expect(search).toHaveValue('Чтение')
    await expect(summary.getByText('Загружаем сводку…', { exact: true })).toBeVisible()
    await expect(list).toHaveCount(0)
    await expect(date).toHaveValue(selected)
  } finally { release() }
  await expect(row(shared)).toHaveCount(2)
  await expect(row(original)).toHaveCount(0)
  for (const [period, button] of [[7, summary.getByRole('button', { name: '7 дней', exact: true })], [30, month]] as const) {
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(row(shared), `Две независимые привычки за ${period} дней`).toHaveCount(2)
    await expect(row(original)).toHaveCount(0)
    for (const total of ['3,30', '9,00']) {
      await expect(row(shared).getByText(`За период: ${total} страниц`, { exact: true })).toBeVisible()
    }
  }
  await expect(date).toHaveValue(selected)
  expect(writes).toEqual([expect.stringMatching(/^PUT \/api\/habits\/[^/]+\/metadata$/)])
})

test('loads a newer habit card on conflict without overwriting and can then edit it', async ({ page }) => {
  await openHabits(page)
  const original = await (await addCheck(page)).locator('strong').innerText()
  const concurrentName = `${original} (из другого окна)`
  const finalName = `${original} (после обновления)`
  const editor = page.getByRole('form', { name: 'Редактирование карточки привычки' })
  const name = editor.getByLabel('Название привычки', { exact: true })
  const description = editor.getByLabel('Описание привычки (необязательно)', { exact: true })
  let first = true
  const revisions: number[] = []
  await page.route('**/api/habits/*/metadata', async route => {
    const input = route.request().postDataJSON()
    revisions.push(input.expected_revision)
    if (first) {
      first = false
      const concurrent = await route.fetch({ postData: { ...input, operation_id: randomUUID(),
        name: concurrentName, description: 'Из другого окна' } })
      expect(concurrent.status()).toBe(200)
      const conflict = await route.fetch()
      expect(conflict.status()).toBe(409)
      return route.fulfill({ response: conflict })
    }
    return route.continue()
  })
  await page.getByRole('button', { name: `Изменить карточку: ${original}`, exact: true }).click()
  await name.fill('Устаревшая правка')
  await editor.getByRole('button', { name: 'Сохранить карточку' }).click()
  await expect(page.getByText(/Карточка уже изменилась/)).toBeVisible()
  await expect(editor).toHaveCount(0)
  await expect(page.getByText('Устаревшая правка', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: `Изменить карточку: ${concurrentName}`, exact: true }).click()
  await expect(name).toHaveValue(concurrentName)
  await expect(description).toHaveValue('Из другого окна')
  await name.fill(finalName)
  await description.fill('')
  await editor.getByRole('button', { name: 'Сохранить карточку' }).click()
  await expect(page.getByRole('button', { name: `Изменить карточку: ${finalName}`, exact: true })).toBeVisible()
  await expect(page.getByText('Из другого окна', { exact: true })).toHaveCount(0)
  expect(revisions).toEqual([1, 2])
})

test('older habits list without card revisions still allows daily marks', async ({ page }) => {
  await page.route('**/api/habits', async route => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    const json = await response.json()
    for (const habit of json) delete habit.revision
    await route.fulfill({ response, json })
  })
  await openHabits(page)
  const habit = await addCheck(page)
  await expect(habit.getByRole('button', { name: /Изменить карточку/ })).toHaveCount(0)
  await habit.getByRole('button', { name: 'Выполнено', exact: true }).click()
  await expect(habit.getByRole('status')).toHaveText('Выполнено')
})

test('finds habits by part of their name without changing the selected day or reading card', async ({ page }) => {
  await openHabits(page)
  const suffix = randomUUID().slice(0, 8)
  const walk = `Утренняя прогулка ${suffix}`
  const stretch = `Утренняя разминка ${suffix}`
  for (const title of [walk, stretch]) {
    await page.getByLabel('Название', { exact: true }).fill(title)
    await page.getByRole('button', { name: 'Добавить привычку' }).click()
    await expect(page.getByText(title, { exact: true })).toBeVisible()
  }
  const cards = page.getByRole('list', { name: 'Список привычек на день' })
  const walking = cards.getByRole('listitem').filter({ hasText: walk })
  const reading = page.getByRole('region', { name: 'Чтение', exact: true })
  const readingStatusLine = reading.locator(':scope > [role=status]')
  const search = page.getByRole('searchbox', { name: 'Поиск привычки по названию' })
  const date = page.getByLabel('День по Москве:')
  const day = await date.inputValue()
  await expect(readingStatusLine).toBeVisible()
  const readingStatus = await readingStatusLine.innerText()

  await search.fill(`  ГУЛКА ${suffix.toUpperCase()}  `)
  await expect(walking).toBeVisible()
  await expect(cards.getByText(stretch, { exact: true })).toHaveCount(0)
  await expect(date).toHaveValue(day)
  await expect(readingStatusLine).toHaveText(readingStatus)

  await walking.getByRole('button', { name: 'Выполнено', exact: true }).click()
  await expect(walking.getByRole('status')).toHaveText('Выполнено')
  const edit = walking.getByRole('button', { name: `Изменить карточку: ${walk}` })
  await edit.click()
  await expect(search).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Очистить поиск', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Отменить правку' }).click()
  await expect(search).toBeEnabled()

  await search.fill(`несовпадающий запрос ${suffix}`)
  await expect(page.getByText('Среди привычек вне архива ничего не найдено.')).toBeVisible()
  await expect(walking).toHaveCount(0)
  await expect(readingStatusLine).toHaveText(readingStatus)
  await page.getByRole('button', { name: 'Очистить поиск', exact: true }).click()
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('')
  await expect(walking.getByRole('status')).toHaveText('Выполнено')
  await expect(cards.getByText(stretch, { exact: true })).toBeVisible()
  await expect(date).toHaveValue(day)
})

test('filters daily habits by type and name without changing reading or the selected date', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await openHabits(page)
  const check = await addCheck(page)
  const quantity = await addQuantityHabit(page)
  const checkName = await check.locator('strong').innerText()
  const date = page.getByLabel('День по Москве:', { exact: true })
  const day = await date.inputValue()
  const reading = page.getByRole('region', { name: 'Чтение', exact: true })
  const search = page.getByRole('searchbox', { name: 'Поиск привычки по названию' })
  const filter = page.getByLabel('Тип привычки', { exact: true })
  const draft = quantity.getByLabel('Количество (страниц)', { exact: true })
  await draft.fill('12')
  await check.getByRole('button', { name: 'Выполнено', exact: true }).click()
  await expect(check.getByRole('status')).toHaveText('Выполнено')

  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(request.method())
  })
  await expect(filter).toHaveValue('all')
  await filter.selectOption('check')
  await expect(check).toBeVisible()
  await expect(quantity).toHaveCount(0)
  await expect(reading).toBeVisible()
  await expect(date).toHaveValue(day)
  await check.getByRole('button', { name: `Изменить карточку: ${checkName}` }).click()
  await expect(filter).toBeDisabled()
  await page.getByRole('button', { name: 'Отменить правку', exact: true }).click()
  await expect(filter).toBeEnabled()

  await filter.selectOption('quantity')
  await expect(check).toHaveCount(0)
  await expect(draft).toHaveValue('12')
  await expect(reading).toBeVisible()
  await search.fill(checkName)
  await expect(page.getByText('Нет привычек с таким названием и типом вне архива.')).toBeVisible()
  await expect(quantity).toHaveCount(0)
  await filter.selectOption('all')
  await expect(check.getByRole('status')).toHaveText('Выполнено')
  await expect(quantity).toHaveCount(0)
  await page.getByRole('button', { name: 'Очистить поиск', exact: true }).click()
  await expect(draft).toHaveValue('12')
  await expect(reading).toBeVisible()
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('resets both habit filters by keyboard while keeping the selected day, archive and summary', async ({page},info) => {
  if (info.project.name === 'phone') await page.setViewportSize({width:320,height:720})
  await openHabits(page)
  const check=await addCheck(page)
  const quantity=await addQuantityHabit(page)
  const archived=await addCheck(page)
  const name=await check.locator('strong').innerText()
  const archivedName=await archived.locator('strong').innerText()
  const archivedId=await page.evaluate(async title=>{
    const records: {id:string;name:string}[]=await (await fetch('/api/habits')).json()
    return records.find(record=>record.name===title)?.id
  },archivedName)
  expect(archivedId).toBeTruthy()
  await page.route('**/api/habits/lifecycle?day=*',async route=>{
    const response=await route.fetch()
    const info=await response.json()
    await route.fulfill({response,json:{...info,habits:info.habits.map((entry:{habit_id:string})=>
      entry.habit_id===archivedId ? {...entry,status:'archived',today_status:'archived',revision:1} : entry)}})
  })
  const date=page.getByLabel('День по Москве:',{exact:true})
  const yesterday=new Date(Date.parse(await date.inputValue())-86_400_000).toISOString().slice(0,10)
  await date.fill(yesterday)
  await expect(date).toHaveValue(yesterday)
  await page.getByRole('button',{name:/^Показать архив/}).click()
  const archive=page.getByRole('button',{name:'Скрыть архив',exact:true})
  await expect(archive).toHaveAttribute('aria-expanded','true')
  await expect(archived).toBeVisible()
  const summary=page.getByRole('region',{name:'Сводка привычек',exact:true})
  const summaryToggle=summary.getByRole('button',{name:'Сводка привычек',exact:true})
  await summaryToggle.click()
  await expect(summaryToggle).toHaveAttribute('aria-expanded','true')
  const search=page.getByRole('searchbox',{name:'Поиск привычки по названию'})
  const filter=page.getByLabel('Тип привычки',{exact:true})
  const reset=page.getByRole('button',{name:'Сбросить фильтры',exact:true})
  const writes:string[]=[]
  page.on('request',request=>{
    if(new URL(request.url()).pathname.startsWith('/api/')&&request.method()!=='GET')writes.push(request.method())
  })
  await expect(reset).toHaveCount(0)
  await search.fill(name)
  await filter.selectOption('check')
  await check.getByRole('button',{name:`Изменить карточку: ${name}`}).click()
  await expect(reset).toBeDisabled()
  await page.getByRole('button',{name:'Отменить правку',exact:true}).click()
  await filter.selectOption('quantity')
  await expect(page.getByText('Нет привычек с таким названием и типом вне архива.')).toBeVisible()
  await expect(archived).toHaveCount(0)
  await reset.focus()
  await page.keyboard.press('Enter')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(filter).toHaveValue('all')
  await expect(reset).toHaveCount(0)
  await expect(check).toBeVisible()
  await expect(quantity).toBeVisible()
  await expect(archived).toBeVisible()
  await expect(archive).toHaveAttribute('aria-expanded','true')
  await expect(summaryToggle).toHaveAttribute('aria-expanded','true')
  await expect(date).toHaveValue(yesterday)
  expect(writes).toEqual([])
})

test('shows a compact seven-day grid across a month boundary and opens a day without saving', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await openHabits(page)
  const habit = await addCheck(page)
  const name = await habit.locator('strong').innerText()
  const date = page.getByLabel('День по Москве:')
  const end = '2026-09-02'
  await date.fill(end)
  await expect(date).toHaveValue(end)

  await page.route(/\/api\/habits\/summary\?/, async route => {
    const params = new URL(route.request().url()).searchParams
    const period = params.get('days')
    if (!['7', '30'].includes(period ?? '') || params.get('end') !== end) return route.continue()
    return route.fulfill({ json: {
      start: period === '7' ? '2026-08-27' : '2026-08-04', end, habits: [{
        habit_id: 'grid-fixture', name, kind: 'check', done: 1, not_done: 1, no_record: 1,
        days: [
          { day: '2026-08-30', status: 'done' },
          { day: '2026-09-01', status: 'not_done' },
          { day: '2026-09-02', status: 'no_record' },
        ],
      }],
    } })
  })
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) {
      writes.push(new URL(request.url()).pathname)
    }
  })
  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const toggle = summary.getByRole('button', { name: 'Сводка привычек' })
  await toggle.click()
  await summary.getByText('По дням', { exact: true }).click()
  await expect(summary.getByRole('list', { name: `Дни: ${name}` })).toBeVisible()

  const weekRange = summary.getByText('Дни сетки: 27.08.2026 – 02.09.2026', { exact: true })
  await expect(weekRange).toHaveCount(0)

  const week = summary.getByRole('button', { name: 'Неделя', exact: true })
  await week.click()
  await expect(week).toHaveAttribute('aria-pressed', 'true')
  await expect(summary.getByRole('list', { name: `Дни: ${name}` })).toHaveCount(0)
  const grid = summary.getByRole('list', { name: `Неделя: ${name}` })
  await expect(weekRange).toBeVisible()
  expect(await weekRange.locator('time').evaluateAll(elements => elements.map(el => el.getAttribute('datetime'))))
    .toEqual(['2026-08-27', '2026-09-02'])
  await expect(summary.getByText('Период по Москве: 27.08.2026 – 02.09.2026', { exact: true })).toBeVisible()
  await summary.getByRole('button', { name: '30 дней', exact: true }).click()
  await expect(summary.getByText('Период по Москве: 04.08.2026 – 02.09.2026', { exact: true })).toBeVisible()
  await expect(weekRange).toHaveCount(0)
  await summary.getByRole('button', { name: 'Календарь', exact: true }).click()
  await summary.getByText('По дням', { exact: true }).click()
  await expect(summary.getByRole('list', { name: `Календарь: ${name}` }).getByRole('listitem')).toHaveCount(30)
  await expect(summary.getByText(/^Дни сетки:/)).toHaveCount(0)
  await summary.getByRole('button', { name: '7 дней', exact: true }).click()
  await expect(summary.getByText('Период по Москве: 27.08.2026 – 02.09.2026', { exact: true })).toBeVisible()
  await summary.getByText('По дням', { exact: true }).click()
  await expect(weekRange).toBeVisible()
  await expect(date).toHaveValue(end)
  await expect(grid.getByRole('listitem')).toHaveCount(7)
  const day = grid.getByRole('button', { name: 'Открыть день привычки 30.08.2026: Выполнено', exact: true })
  await expect(day).toBeVisible()
  await expect(grid.getByRole('button', { name: 'Открыть день привычки 01.09.2026: Не выполнено', exact: true })).toBeVisible()
  await expect(grid.getByRole('button', { name: 'Открыть день привычки 02.09.2026: Нет записи', exact: true })).toBeVisible()
  await expect(grid.getByRole('img', { name: '31.08.2026: день не учитывается', exact: true })).toBeVisible()
  await expect(grid.getByRole('button')).toHaveCount(3)
  expect(await grid.locator('time').evaluateAll(elements => elements.map(el => el.getAttribute('datetime')))).toEqual([
    '2026-08-27', '2026-08-28', '2026-08-29', '2026-08-30', '2026-08-31', '2026-09-01', '2026-09-02',
  ])
  expect(await grid.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  if (testInfo.project.name === 'phone') await day.tap()
  else await day.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(date).toHaveValue('2026-08-30')
  await expect(date).toBeFocused()
  expect(writes).toEqual([])
})

test('opens a real skipped day from the weekly grid without changing adjacent dates', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await openHabits(page)
  const habit = await addCheck(page)
  const name = await habit.locator('strong').innerText()
  const catalogue = await page.request.get('/api/habits')
  expect(catalogue.ok()).toBe(true)
  const id = (await catalogue.json() as { id: string; name: string }[]).find(row => row.name === name)?.id
  expect(id).toBeTruthy()
  const today = await page.request.get('/api/habits/marks')
  expect(today.ok()).toBe(true)
  const day: string = (await today.json()).day
  const picker = page.getByLabel('День по Москве:', { exact: true })
  await picker.fill(day)
  const neighbor = (offset: number) => {
    const date = new Date(`${day}T12:00:00Z`)
    date.setUTCDate(date.getUTCDate() + offset)
    return date.toISOString().slice(0, 10)
  }
  const adjacent = [neighbor(-1), neighbor(1)]
  const read = async (date: string) => {
    const response = await page.request.get('/api/habits/marks', { params: { day: date } })
    expect(response.ok()).toBe(true)
    const data = await response.json()
    expect(data.day).toBe(date)
    const belongsToHabit = (row: { habit_id: string }) => row.habit_id === id
    return { marks: data.marks.filter(belongsToHabit), cleared: data.cleared_marks.filter(belongsToHabit) }
  }
  const daily = page.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
  const skip = daily.getByRole('button', { name: 'Не выполнено', exact: true })
  await expect(daily.getByRole('status')).toHaveText('Нет записи')
  await skip.click()
  await expect(skip).toHaveAttribute('aria-pressed', 'true')
  const before = await Promise.all([day, ...adjacent].map(read))
  expect(before[0].marks).toMatchObject([{ habit_id: id, status: 'not_done', revision: 1 }])
  expect(before.slice(1)).toEqual(adjacent.map(() => ({ marks: [], cleared: [] })))

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) writes.push(path)
  })
  const summary = page.getByRole('region', { name: 'Сводка привычек' })
  const toggle = summary.getByRole('button', { name: 'Сводка привычек', exact: true })
  await toggle.click()
  await summary.getByRole('button', { name: 'Неделя', exact: true }).click()
  const row = summary.getByRole('list', { name: 'Итоги по привычкам' }).getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
  await expect(row.getByText('Не выполнено: 1', { exact: true })).toBeVisible()
  await row.getByText('По дням', { exact: true }).click()
  const grid = row.getByRole('list', { name: `Неделя: ${name}` })
  const label = (date: string) => date.split('-').reverse().join('.')
  await expect(grid.getByRole('img', { name: `${label(adjacent[0])}: день не учитывается`, exact: true })).toBeVisible()
  await expect(grid.locator(`time[datetime="${adjacent[1]}"]`)).toHaveCount(0)
  const target = grid.getByRole('button', { name: `Открыть день привычки ${label(day)}: Не выполнено`, exact: true })
  if (info.project.name === 'phone') await target.tap()
  else await target.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(picker).toBeFocused()
  await expect(picker).toHaveValue(day)
  await expect(skip).toHaveAttribute('aria-pressed', 'true')
  await expect(daily.getByRole('status')).toHaveText('Не выполнено')
  expect(await Promise.all([day, ...adjacent].map(read))).toEqual(before)
  expect(writes).toEqual([])
})

test('filters only the summary by normalized name and keeps separate totals for duplicate names', async ({page},info) => {
  if (info.project.name === 'phone') await page.setViewportSize({width:320,height:720})
  await openHabits(page)
  const suffix = randomUUID().slice(0,8)
  const duplicate = `Йога ${suffix}`
  const other = `Заметки ${suffix}`
  const dayList = page.getByRole('list',{name:'Список привычек на день'})
  const date = page.getByLabel('День по Москве:',{exact:true})
  const selected = await date.inputValue()
  const daySearch = page.getByLabel('Поиск привычки по названию',{exact:true})
  const duplicates = dayList.getByRole('listitem').filter({has:page.getByText(duplicate,{exact:true})})
  for (const [title, expected] of [[duplicate,1],[duplicate,2],[other,1]] as const) {
    await page.getByLabel('Название',{exact:true}).fill(title)
    await page.getByRole('button',{name:'Добавить привычку',exact:true}).click()
    await expect(dayList.getByText(title,{exact:true})).toHaveCount(expected)
  }
  await duplicates.nth(0).getByRole('button',{name:'Выполнено',exact:true}).click()
  await expect(duplicates.nth(0).getByRole('status')).toHaveText('Выполнено')
  await duplicates.nth(1).getByRole('button',{name:'Не выполнено',exact:true}).click()
  await expect(duplicates.nth(1).getByRole('status')).toHaveText('Не выполнено')
  await daySearch.fill(suffix)
  await expect(dayList.getByRole('listitem')).toHaveCount(3)

  const summary = page.getByRole('region',{name:'Сводка привычек'})
  await summary.getByRole('button',{name:'Сводка привычек',exact:true}).click()
  const month = summary.getByRole('button',{name:'30 дней',exact:true})
  await month.click()
  const list = summary.getByRole('list',{name:'Итоги по привычкам'})
  await expect(list.getByText(other,{exact:true})).toBeVisible()
  const range = summary.getByText('Период по Москве:',{exact:false})
  const before = await range.innerText()
  const traffic:string[] = []
  page.on('request',req=>{
    const path = new URL(req.url()).pathname
    if (path === '/api/habits/summary' || (path.startsWith('/api/habits') && req.method() !== 'GET')) traffic.push(path)
  })
  const search = summary.getByRole('searchbox',{name:'Поиск по названию в сводке',exact:true})
  await search.fill(`  ${duplicate.toUpperCase().normalize('NFD')}  `)
  const matches = list.getByRole('listitem')
  await expect(matches).toHaveCount(2)
  await expect(matches.filter({has:page.getByText('Выполнено: 1',{exact:true})})).toHaveCount(1)
  await expect(matches.filter({has:page.getByText('Не выполнено: 1',{exact:true})})).toHaveCount(1)
  await expect(list.getByText(other,{exact:true})).toBeHidden()
  await matches.first().getByText('По дням',{exact:true}).click()
  const firstDetails = matches.first().getByRole('list',{name:`Дни: ${duplicate}`})
  await expect(firstDetails).toBeVisible()

  await search.fill('нет-' + suffix)
  await expect(summary.getByText('В сводке нет привычок с таким названием.',{exact:true})).toBeVisible()
  await summary.getByRole('button',{name:'Очистить поиск в сводке',exact:true}).press('Enter')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(list.getByText(other,{exact:true})).toBeVisible()
  await expect(list.getByRole('listitem').filter({has:page.getByText(duplicate,{exact:true})}).first()
    .getByRole('list',{name:`Дни: ${duplicate}`})).toBeVisible()
  await expect(daySearch).toHaveValue(suffix)
  await expect(dayList.getByRole('listitem')).toHaveCount(3)
  await expect(date).toHaveValue(selected)
  await expect(month).toHaveAttribute('aria-pressed','true')
  await expect(range).toHaveText(before)
  expect(traffic).toEqual([])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('keeps each quantity unit visible in its add and correction labels on a narrow screen', async ({page},info) => {
  if (info.project.name==='phone') await page.setViewportSize({width:320,height:720})
  await openHabits(page)
  const longUnit='условнаяединицаизмерения'.repeat(2).slice(0,40)
  const tags=[[`Привычка с длинной единицей ${randomUUID().slice(0,8)}`,longUnit],
    [`Привычка с короткой единицей ${randomUUID().slice(0,8)}`,'км']] as const
  const list=page.getByRole('list',{name:'Список привычек на день'})
  const card=(name:string)=>list.getByRole('listitem').filter({has:page.getByText(name,{exact:true})})
  for (const [name,unit] of tags) {
    await page.getByLabel('Название',{exact:true}).fill(name)
    await page.getByLabel('Как отслеживать').selectOption('quantity')
    await page.getByLabel('Единица измерения').fill(unit)
    await page.getByRole('button',{name:'Добавить привычку',exact:true}).click()
    await expect(card(name).getByText(`Количество · ${unit}`,{exact:true})).toBeVisible()
  }
  const [first,second]=tags.map(([name])=>card(name))
  const add=async(row:typeof first,unit:string,value:string,total:string)=>{
    const label=`Количество (${unit})`
    await expect(row.locator('label').filter({hasText:label})).toBeVisible()
    const field=row.getByLabel(label,{exact:true})
    await expect(field).toHaveAttribute('inputmode','decimal')
    await field.fill(value)
    await row.getByRole('button',{name:'Записать количество',exact:true}).click()
    await expect(row.getByRole('status')).toHaveText(`За день: ${total} ${unit}`)
  }
  await expect(first.getByLabel('Количество (км)',{exact:true})).toHaveCount(0)
  await expect(second.getByLabel(`Количество (${longUnit})`,{exact:true})).toHaveCount(0)
  await add(first,longUnit,'1,25','1,25')
  await add(second,'км','3,5','3,50')
  await add(first,longUnit,'0,75','2,00')
  await first.getByText('Записи за день (2)',{exact:true}).press('Enter')
  const records = (card: typeof first) => card.getByRole('list', {
    name: 'Количественные записи за день', exact: true,
  })
  const recordValues = (card: typeof first) => records(card).locator('li > span')
  await expect(records(first).getByText(`1,25 ${longUnit}`, {exact:true})).toBeVisible()
  await expect(records(first).getByText(`0,75 ${longUnit}`, {exact:true})).toBeVisible()
  await first.getByRole('button',{name:`Исправить запись: 0,75 ${longUnit}`,exact:true}).press('Enter')
  const label=`Исправленное количество (${longUnit})`
  const visibleLabel=first.locator('label').filter({hasText:label})
  const correction=first.getByLabel(label,{exact:true})
  await expect(visibleLabel).toBeVisible()
  expect(await visibleLabel.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await expect(correction).toHaveValue('0,75')
  await correction.fill('1,10')
  await first.getByRole('button',{name:'Сохранить исправление',exact:true}).press('Enter')
  await expect(first.getByRole('status')).toHaveText(`За день: 2,35 ${longUnit}`)
  await expect(first.getByText('Записи за день (2)',{exact:true})).toBeVisible()
  await page.reload()
  await expect(first.getByRole('status')).toHaveText(`За день: 2,35 ${longUnit}`)
  await expect(second.getByRole('status')).toHaveText('За день: 3,50 км')
  await first.getByText('Записи за день (2)', {exact:true}).press('Enter')
  await second.getByText('Записи за день (1)', {exact:true}).press('Enter')
  await expect(records(first).getByText(`1,25 ${longUnit}`, {exact:true})).toBeVisible()
  await expect(records(first).getByText(`1,10 ${longUnit}`, {exact:true})).toBeVisible()
  await expect(records(first).getByText(`0,75 ${longUnit}`, {exact:true})).toHaveCount(0)
  await expect(recordValues(second)).toHaveText(['3,50 км'])
  await expect(records(second).getByRole('button', {name:'Удалить запись: 3,50 км', exact:true})).toBeVisible()
  for (const [name,unit] of tags) {
    await expect(card(name).getByText(`Количество · ${unit}`,{exact:true})).toBeVisible()
    await expect(card(name).getByLabel(`Количество (${unit})`,{exact:true})).toBeVisible()
  }
})
test('keeps one habit search result when crossing its archive date in both directions', async ({page},info) => {
  if (info.project.name==='phone') await page.setViewportSize({width:320,height:720})
  await openHabits(page)
  const name=`Чтение у окна ${randomUUID().slice(0,8)}`
  const input=page.getByLabel('Название',{exact:true})
  await input.fill(name)
  await page.getByRole('button',{name:'Добавить привычку'}).click()
  const matching=page.getByText(name,{exact:true})
  await expect(matching).toBeVisible()
  const read=await page.request.get('/api/habits')
  expect(read.ok()).toBe(true)
  const id=(await read.json() as {id:string;name:string}[]).find(habit=>habit.name===name)?.id
  expect(id).toBeTruthy()

  const before='2002-04-30'
  const start='2002-05-01'
  await page.route(/\/api\/habits$/,async route=>{
    if (route.request().method()!=='GET') return route.continue()
    const response=await route.fetch()
    const data=await response.json()
    await route.fulfill({response,json:data.map((habit:{id:string})=>
      habit.id===id ? {...habit,created_at:'2002-04-01T10:00:00Z'} : habit)})
  })
  await page.route('**/api/habits/lifecycle?day=*',async route=>{
    const response=await route.fetch()
    const info=await response.json()
    const archived=info.day>=start
    await route.fulfill({response,json:{...info,habits:info.habits.map((entry:{habit_id:string})=>
      entry.habit_id!==id ? entry : {...entry,status:archived?'archived':'active',
        today_status:'archived',archived_since:archived?start:null,scheduled:null,revision:1})}})
  })
  await page.reload()
  const habits=page.getByRole('region',{name:'Мои привычки',exact:true})
  const card=habits.getByRole('listitem').filter({has:matching})
  const date=page.getByLabel('День по Москве:',{exact:true})
  const search=habits.getByRole('searchbox',{name:'Поиск привычки по названию'})
  const query=`  ${name.toUpperCase()}  `
  const show=habits.getByRole('button',{name:/^Показать архив/})
  const hide=habits.getByRole('button',{name:'Скрыть архив',exact:true})
  const archiveCount=habits.getByText(/^Показано архивных привычек:/)
  const outside=habits.getByText('Среди привычек вне архива ничего не найдено.',{exact:true})
  const writes:string[]=[]
  page.on('request',req=>{
    const path=new URL(req.url()).pathname
    if (path.startsWith('/api/habits') && req.method()!=='GET') writes.push(path)
  })
  await date.fill(before)
  await search.fill(query)
  await expect(card).toHaveCount(1)
  await expect(card.getByText('Состояние на выбранный день: Активна',{exact:true})).toBeVisible()
  await expect(card.getByRole('button',{name:'Выполнено',exact:true})).toBeVisible()
  await expect(outside).toHaveCount(0)
  await expect(habits.locator('#habit-search-scope')).toHaveCount(0)

  const next=page.getByRole('button',{name:'Следующий день',exact:true})
  const previous=page.getByRole('button',{name:'Предыдущий день',exact:true})
  await next.click()
  await expect(date).toHaveValue(start)
  await expect(show).toHaveAttribute('aria-expanded','false')
  await expect(card).toHaveCount(0)
  await expect(outside).toBeVisible()
  await expect(search).toHaveAccessibleDescription('Архив закрыт и не участвует в поиске.')
  await show.click()
  await expect(hide).toHaveAttribute('aria-expanded','true')
  await expect(card).toHaveCount(1)
  await expect(card.getByText('Состояние на выбранный день: В архиве',{exact:true})).toBeVisible()
  await expect(card.locator('time')).toHaveAttribute('datetime',start)
  await expect(archiveCount).toHaveText(/^Показано архивных привычек: 1 из /)
  await expect(card.getByRole('button',{name:'Выполнено',exact:true})).toHaveCount(0)

  await previous.click()
  await expect(date).toHaveValue(before)
  await expect(card).toHaveCount(1)
  await expect(card.getByText('Состояние на выбранный день: Активна',{exact:true})).toBeVisible()
  await expect(card.locator('time')).toHaveCount(0)
  await expect(archiveCount).toHaveCount(0)
  await expect(outside).toHaveCount(0)
  await expect(habits.locator('#habit-search-scope')).toHaveCount(0)
  await expect(search).toHaveValue(query)
  await next.click()
  await expect(date).toHaveValue(start)
  await expect(card.locator('time')).toHaveAttribute('datetime',start)
  await expect(archiveCount).toHaveText(/^Показано архивных привычек: 1 из /)
  await expect(card).toHaveCount(1)
  await expect(search).toHaveValue(query)
  await hide.click()
  await expect(card).toHaveCount(0)
  await expect(outside).toBeVisible()
  await expect(search).toHaveAccessibleDescription('Архив закрыт и не участвует в поиске.')
  expect(writes).toEqual([])
})

test('keeps all 30 Moscow dates in the habit calendar across New Year',async({page},info)=>{
  if(info.project.name==='phone') await page.setViewportSize({width:320,height:720})
  await openHabits(page)
  const habit=await addCheck(page)
  const name=await habit.locator('strong').innerText()
  const date=page.getByLabel('День по Москве:',{exact:true})
  const start='2022-12-13', end='2023-01-11'
  const days=[
    {day:'2022-12-29',status:'done'},
    {day:'2022-12-31',status:'not_done'},
    {day:'2023-01-02',status:'no_record'},
  ]
  await page.route(/\/api\/habits\/summary\?/,route=>{
    const params=new URL(route.request().url()).searchParams
    if(params.get('days')!=='30'||params.get('end')!==end) return route.continue()
    return route.fulfill({json:{start,end,habits:[{
      habit_id:'year-grid-fixture',name,kind:'check',done:1,not_done:1,no_record:1,days,
    }]}})
  })
  const writes:string[]=[]
  page.on('request',req=>{
    const path=new URL(req.url()).pathname
    if(path.startsWith('/api/habits')&&!['GET','HEAD'].includes(req.method())) writes.push(path)
  })
  await date.fill(end)
  const summary=page.getByRole('region',{name:'Сводка привычек',exact:true})
  const toggle=summary.getByRole('button',{name:'Сводка привычек',exact:true})
  await toggle.click()
  await summary.getByRole('button',{name:'30 дней',exact:true}).click()
  const calendar=summary.getByRole('button',{name:'Календарь',exact:true})
  await calendar.click()
  await expect(calendar).toHaveAttribute('aria-pressed','true')
  await expect(summary.getByText('Период по Москве: 13.12.2022 – 11.01.2023',{exact:true})).toBeVisible()
  await summary.getByText('По дням',{exact:true}).click()
  const grid=summary.getByRole('list',{name:`Календарь: ${name}`,exact:true})
  const expected=[
    ...Array.from({length:19},(_,i)=>`2022-12-${i+13}`),
    ...Array.from({length:11},(_,i)=>`2023-01-${String(i+1).padStart(2,'0')}`),
  ]
  await expect(grid.getByRole('listitem')).toHaveCount(30)
  expect(await grid.locator('time').evaluateAll(nodes=>nodes.map(el=>el.getAttribute('datetime')))).toEqual(expected)
  const axis=summary.locator('.habit-summary-weekdays')
  await expect(axis.locator('span')).toHaveText(['Пн','Вт','Ср','Чт','Пт','Сб','Вс'])
  const x=async(day:string)=>grid.getByRole('listitem').filter({has:page.locator(`time[datetime="${day}"]`)})
    .evaluate(el=>el.getBoundingClientRect().x)
  const left=await grid.evaluate(el=>el.getBoundingClientRect().x)
  expect(await x('2022-12-19')).toBeCloseTo(left,0)
  expect(await x('2023-01-02')).toBeCloseTo(left,0)
  expect(await x('2022-12-13')).toBeGreaterThan(left)
  expect(await x('2022-12-13')).toBeCloseTo(await x('2022-12-20'),0)
  expect(await x('2023-01-01')).toBeGreaterThan(await x('2022-12-31'))
  await expect(grid.getByRole('button')).toHaveCount(3)
  await expect(grid.getByRole('img',{name:'30.12.2022: день не учитывается',exact:true})).toBeVisible()
  await expect(grid.getByRole('img',{name:'01.01.2023: день не учитывается',exact:true})).toBeVisible()
  const december=grid.getByRole('button',{name:'Открыть день привычки 31.12.2022: Не выполнено',exact:true})
  await expect(grid.getByRole('button',{name:'Открыть день привычки 02.01.2023: Нет записи',exact:true})).toBeVisible()
  expect(await grid.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  if(info.project.name==='phone') await december.tap()
  else await december.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded','false')
  await expect(date).toHaveValue('2022-12-31')
  await expect(date).toBeFocused()
  expect(writes).toEqual([])
})

test('keeps the selected habit summary when opening and closing the archive', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await openHabits(page)
  const sharedName = `Чтение ${randomUUID().slice(0, 8)}`
  const activeName = `${sharedName} утром`
  const archivedName = `${sharedName} вечером`
  const habits = page.getByRole('region', { name: 'Мои привычки', exact: true })
  const card = (name: string) => habits.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  for (const name of [activeName, archivedName]) {
    await page.getByLabel('Название', { exact: true }).fill(name)
    await page.getByRole('button', { name: 'Добавить привычку' }).click()
    await expect(card(name)).toBeVisible()
  }
  await card(activeName).getByRole('button', { name: 'Выполнено', exact: true }).click()
  await expect(card(activeName).getByRole('status')).toHaveText('Выполнено')
  const response = await page.request.get('/api/habits')
  expect(response.ok()).toBe(true)
  const archivedId = (await response.json() as { id: string; name: string }[])
    .find(habit => habit.name === archivedName)?.id
  expect(archivedId).toBeTruthy()
  // Supply an already archived daily card without waiting for tomorrow's lifecycle change.
  await page.route('**/api/habits/lifecycle?day=*', async route => {
    const response = await route.fetch()
    const info = await response.json()
    await route.fulfill({ response, json: { ...info, habits: info.habits.map((entry: { habit_id: string }) =>
      entry.habit_id === archivedId ? { ...entry, status: 'archived', today_status: 'archived', scheduled: null } : entry) } })
  })
  await page.reload()
  const date = page.getByLabel('День по Москве:', { exact: true })
  await expect(card(activeName).getByRole('status')).toHaveText('Выполнено')
  const selected = await date.inputValue()
  expect(selected).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  const search = habits.getByRole('searchbox', { name: 'Поиск привычки по названию' })
  const scope = habits.locator('#habit-search-scope')
  const type = habits.getByLabel('Тип привычки', { exact: true })
  await search.fill('   ')
  await expect(scope).toHaveCount(0)
  await type.selectOption('check')
  await search.fill(sharedName)
  const show = habits.getByRole('button', { name: /^Показать архив/ })
  const hide = habits.getByRole('button', { name: 'Скрыть архив', exact: true })
  await expect(show).toHaveAttribute('aria-expanded', 'false')
  await expect(search).toHaveAccessibleDescription('Архив закрыт и не участвует в поиске.')
  await expect(card(archivedName)).toHaveCount(0)

  const summary = page.getByRole('region', { name: 'Сводка привычек', exact: true })
  const toggle = summary.getByRole('button', { name: 'Сводка привычек', exact: true })
  const period = summary.getByRole('button', { name: '30 дней', exact: true })
  const summarySearch = summary.getByRole('searchbox', { name: 'Поиск по названию в сводке' })
  const calendar = summary.getByRole('button', { name: 'Календарь', exact: true })
  const list = summary.getByRole('button', { name: 'Список', exact: true })
  const reads: { days: string | null; end: string | null }[] = []
  const writes: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname === '/api/habits/summary') {
      reads.push({ days: url.searchParams.get('days'), end: url.searchParams.get('end') })
    }
    if (url.pathname.startsWith('/api/habits') && !['GET', 'HEAD'].includes(request.method())) writes.push(url.pathname)
  })
  await toggle.click()
  await period.click()
  await summarySearch.fill(activeName)
  const row = summary.getByRole('list', { name: 'Итоги по привычкам' }).getByRole('listitem')
    .filter({ has: page.getByText(activeName, { exact: true }) })
  await expect(row.getByText('Выполнено: 1', { exact: true })).toBeVisible()
  await row.getByText('По дням', { exact: true }).click()
  const expectedReads = [{ days: '7', end: selected }, { days: '30', end: selected }]
  expect(reads).toEqual(expectedReads)

  const checkSummary = async (mode: 'calendar' | 'list') => {
    await expect(date).toHaveValue(selected)
    await expect(search).toHaveValue(sharedName)
    await expect(type).toHaveValue('check')
    await expect(summarySearch).toHaveValue(activeName)
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(period).toHaveAttribute('aria-pressed', 'true')
    await expect(mode === 'calendar' ? calendar : list).toHaveAttribute('aria-pressed', 'true')
    await expect(summary.locator('.habit-summary-range time').last()).toHaveAttribute('datetime', selected)
    await expect(row.getByText('Выполнено: 1', { exact: true })).toBeVisible()
    const days = row.getByRole('list', { name: `${mode === 'calendar' ? 'Календарь' : 'Дни'}: ${activeName}`, exact: true })
    await expect(days.locator(`[data-state="done"] time[datetime="${selected}"]`)).toBeVisible()
    if (mode === 'calendar') await expect(days.getByRole('listitem')).toHaveCount(30)
  }

  await calendar.click()
  for (const mode of ['calendar', 'list'] as const) {
    if (mode === 'list') await list.click()
    await checkSummary(mode)
    await show.click()
    await expect(hide).toHaveAttribute('aria-expanded', 'true')
    await expect(scope).toHaveText('Поиск включает архивные привычки.')
    await expect(habits.getByText(/^Показано архивных привычек: 1 из /)).toBeVisible()
    await expect(card(archivedName).getByText('Состояние на выбранный день: В архиве', { exact: true })).toBeVisible()
    await checkSummary(mode)
    if (info.project.name === 'phone') await hide.tap()
    else await hide.press('Enter')
    await expect(show).toHaveAttribute('aria-expanded', 'false')
    await expect(search).toHaveAccessibleDescription('Архив закрыт и не участвует в поиске.')
    await expect(card(archivedName)).toHaveCount(0)
    await expect(habits.getByText(/^Показано архивных привычек:/)).toHaveCount(0)
    await checkSummary(mode)
  }
  await expect(card(activeName).getByRole('status')).toHaveText('Выполнено')
  expect(reads).toEqual(expectedReads)
  expect(writes).toEqual([])
})

test('counts distinct habit cards for the loaded period and hides stale counts', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await openHabits(page)
  const date = page.getByLabel('День по Москве:', { exact: true })
  const end = '1991-04-30'
  await date.fill(end)

  const sameName = 'Чтение у окна'
  const card = (id: string, name: string) => ({
    habit_id: id, name, kind: 'check', done: 1, not_done: 0, no_record: 0, days: [{ day: end, status: 'done' }],
  })
  const first = card('summary-first-check', sameName)
  const second = card('summary-second-check', sameName)
  const unrelated = card('summary-other-check', 'Рисование')
  let failMonth = true
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const reads: string[] = []
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/habits') && !['GET', 'HEAD'].includes(request.method())) writes.push(path)
  })
  await page.route(/\/api\/habits\/summary\?/, async route => {
    const q = new URL(route.request().url()).searchParams
    const days = q.get('days')
    reads.push(`${days}/${q.get('end')}`)
    if (days === '30' && failMonth) {
      failMonth = false
      await gate
      return route.fulfill({ status: 503, json: {} })
    }
    const items = days === '7' ? [first, second, unrelated] : [first, second]
    await route.fulfill({ json: { start: days === '7' ? '1991-04-24' : '1991-04-01', end, habits: items } })
  })

  const summary = page.getByRole('region', { name: 'Сводка привычек', exact: true })
  const search = summary.getByRole('searchbox', { name: 'Поиск по названию в сводке', exact: true })
  const count = summary.getByText(/^Совпадений:/)
  const rows = summary.getByRole('list', { name: 'Итоги по привычкам' }).getByRole('listitem')
  const month = summary.getByRole('button', { name: '30 дней', exact: true })
  try {
    await summary.getByRole('button', { name: 'Сводка привычек', exact: true }).click()
    await expect(rows).toHaveCount(3)
    await expect(count).toHaveCount(0)
    await search.fill(`  ${sameName.toUpperCase()}  `)
    await expect(count).toHaveText('Совпадений: 2 из 3.')
    await expect(rows).toHaveCount(2)
    await month.click()
    await expect(summary.getByText('Загружаем сводку…', { exact: true })).toBeVisible()
    await expect(count).toHaveCount(0)
  } finally { release() }
  await expect(summary.getByRole('alert')).toHaveText('Не удалось загрузить сводку.')
  await expect(count).toHaveCount(0)
  await summary.getByRole('button', { name: 'Повторить загрузку сводки', exact: true }).click()
  await expect(count).toHaveText('Совпадений: 2 из 2.')
  await search.fill('нет совпадений')
  await expect(count).toHaveText('Совпадений: 0 из 2.')
  await expect(summary.getByText('В сводке нет привычок с таким названием.', { exact: true })).toBeVisible()
  await search.fill('  ')
  await expect(count).toHaveCount(0)
  await expect(rows).toHaveCount(2)
  await search.fill(sameName)
  await summary.getByRole('button', { name: 'Очистить поиск в сводке', exact: true }).press('Enter')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(count).toHaveCount(0)
  await expect(month).toHaveAttribute('aria-pressed', 'true')
  await expect(date).toHaveValue(end)
  expect(reads).toEqual([`7/${end}`, `30/${end}`, `30/${end}`])
  expect(writes).toEqual([])
})

test('sorts only visible active habits and preserves ties, filters and archive', async ({page},info) => {
  if(info.project.name==='phone') await page.setViewportSize({width:320,height:720})
  const fixtures = [
    {id:'last',name:'Тест Яблоко',description:'Последняя',state:'active',kind:'check'},
    {id:'archive',name:'Тест Азбука',description:'Архивная',state:'archived',kind:'check'},
    {id:'tie-one',name:'Тест Ёлка',description:'Первая одинаковая',state:'active',kind:'check'},
    {id:'paused',name:'Тест Буква',description:'На паузе',state:'paused',kind:'check'},
    {id:'tie-two',name:'ТЕСТ ёлка',description:'Вторая одинаковая',state:'active',kind:'check'},
    {id:'first',name:'Тест Волна',description:'Первая',state:'active',kind:'check'},
    {id:'hidden',name:'Тест Апельсин',description:'Другой тип',state:'active',kind:'quantity'},
  ]
  await page.route(/\/api\/habits$/,route=>route.fulfill({json:fixtures.map(({id,name,kind,description})=>
    ({id,name,kind,description,unit:kind==='quantity'?'шт.':null,created_at:'2010-01-01T00:00:00Z',revision:1}))}))
  await page.route(/\/api\/habits\/lifecycle\?/,async route=>{
    const real=await route.fetch()
    const original=await real.json()
    await route.fulfill({response:real,json:{...original,habits:fixtures.map(({id,state})=>
      ({habit_id:id,status:state,today_status:state,revision:1,scheduled:null}))}})
  })
  await openHabits(page)
  const day=page.getByLabel('День по Москве:',{exact:true})
  const selected='1981-05-11'
  await day.fill(selected)
  const habits=page.getByRole('region',{name:'Мои привычки',exact:true})
  const sort=habits.getByLabel('Порядок привычек',{exact:true})
  const kind=habits.getByLabel('Тип привычки',{exact:true})
  const search=habits.getByRole('searchbox',{name:'Поиск привычки по названию'})
  const rows=habits.getByRole('list',{name:'Список привычек на день'}).locator(':scope > li')
  await habits.getByRole('button',{name:/^Показать архив/}).click()
  const archive=habits.getByRole('button',{name:'Скрыть архив',exact:true})
  await search.fill('тест')
  await kind.selectOption('check')
  await expect(sort).toHaveValue('original')
  const labels=rows.locator(':scope > p:first-of-type')
  const initial=fixtures.slice(0,-1).map(item=>item.description)
  await expect(labels).toHaveText(initial)
  const requests:string[]=[]
  page.on('request',req=>{
    if(new URL(req.url()).pathname.startsWith('/api/')) requests.push(req.method()+' '+req.url())
  })
  await sort.focus()
  await sort.selectOption('title')
  await expect(sort).toBeFocused()
  await expect(labels).toHaveText(['Первая','Архивная','Первая одинаковая','На паузе','Вторая одинаковая','Последняя'])
  await expect(day).toHaveValue(selected)
  await expect(search).toHaveValue('тест')
  await expect(kind).toHaveValue('check')
  await expect(archive).toHaveAttribute('aria-expanded','true')
  await sort.selectOption('original')
  await expect(labels).toHaveText(initial)
  expect(requests).toEqual([])
})

test('counts only matching active habits after their selected-day states are confirmed', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const rows = [
    { id: 'check-stretch', name: 'Растяжка', kind: 'check', status: 'active' },
    { id: 'quantity-stretch', name: 'Растяжка', kind: 'quantity', status: 'active' },
    { id: 'active-other', name: 'Разминка', kind: 'check', status: 'active' },
    { id: 'paused-stretch', name: 'Растяжка', kind: 'check', status: 'paused' },
    { id: 'archived-stretch', name: 'Растяжка', kind: 'check', status: 'archived' },
  ]
  await page.route(/\/api\/habits$/, route => route.fulfill({ json: rows.map(({ id, name, kind }) => ({
    id, name, kind, description: id, unit: kind === 'quantity' ? 'мин' : null,
    created_at: '1997-03-01T10:00:00Z', revision: 1,
  })) }))
  const less = '1997-03-03'
  let fail = true
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/habits/lifecycle?day=*', async route => {
    const day = new URL(route.request().url()).searchParams.get('day')
    if (day === less && fail) {
      await gate
      return route.fulfill({ status: 503, json: {} })
    }
    return route.fulfill({ json: {
      day, today: '2025-01-21', next_effective_day: '2025-01-22',
      habits: rows.map(({ id, status }) => ({
        habit_id: id, status: day === less && id === 'check-stretch' ? 'paused' : status,
        today_status: status, revision: 1, scheduled: null,
      })),
    } })
  })

  await openHabits(page)
  const list = page.getByRole('region', { name: 'Мои привычки', exact: true })
  const count = list.getByText(/^Показано активных привычек:/)
  const search = list.getByRole('searchbox', { name: 'Поиск привычки по названию' })
  const type = list.getByLabel('Тип привычки', { exact: true })
  const date = page.getByLabel('День по Москве:', { exact: true })
  await expect(search).toBeVisible()
  await expect(list.getByRole('button', { name: /^Показать архив/ })).toBeVisible()
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/habits') && request.method() !== 'GET') writes.push(request.method())
  })
  await expect(count).toHaveCount(0)
  await type.selectOption('check')
  await expect(count).toHaveText('Показано активных привычек: 2 из 3.')
  await search.fill('  РАСТЯЖКА  ')
  await expect(count).toHaveText('Показано активных привычек: 1 из 3.')
  await type.selectOption('all')
  await expect(count).toHaveText('Показано активных привычек: 2 из 3.')
  await list.getByRole('button', { name: /^Показать архив/ }).click()
  await expect(list.getByRole('listitem').filter({ has: page.getByText('Растяжка', { exact: true }) })).toHaveCount(4)
  await expect(count).toHaveText('Показано активных привычек: 2 из 3.')
  await search.fill('нет совпадений')
  await expect(count).toHaveText('Показано активных привычек: 0 из 3.')
  await search.fill('Растяжка')
  try {
    await date.fill(less)
    await expect(count).toHaveCount(0)
  } finally {
    release()
  }
  await expect(list.getByText('Не удалось загрузить состояния привычек.')).toBeVisible()
  await expect(count).toHaveCount(0)
  fail = false
  await list.getByRole('button', { name: 'Повторить загрузку состояний' }).click()
  await expect(count).toHaveText('Показано активных привычек: 1 из 2.')
  await expect(search).toHaveValue('Растяжка')
  await expect(date).toHaveValue(less)
  await list.getByRole('button', { name: 'Очистить поиск' }).click()
  await expect(count).toHaveCount(0)
  expect(writes).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
