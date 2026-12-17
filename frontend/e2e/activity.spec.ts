import { expect, test, type Page } from '@playwright/test'

async function openHabits(page: Page) {
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  return { date, card: page.getByRole('region', { name: 'Прогулка', exact: true }) }
}

test('marks and clears only the selected Moscow day, replaying the exact unconfirmed save', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const { date, card } = await openHabits(page)
  const day = '2000-02-28'
  const markDay = card.locator('#walk-mark-day time')
  const description = 'День по Москве: 28.02.2000.'
  await date.fill(day)
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  const attempts: unknown[] = []
  await page.route(/\/api\/activity\/walk$/, async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    attempts.push(route.request().postDataJSON())
    if (attempts.length !== 1) return route.continue()
    const applied = await route.fetch()
    expect(applied.status()).toBe(200)
    await route.abort('failed')
  })
  const mark = card.getByRole('button', { name: 'Отметить прогулку', exact: true })
  await expect(markDay).toBeVisible()
  await expect(markDay).toHaveAttribute('datetime', day)
  await expect(mark).toHaveAccessibleDescription(description)
  await mark.click()
  await expect(card.getByRole('alert')).toContainText('Не удалось подтвердить')
  await expect(date).toBeDisabled()
  const retry = card.getByRole('button', { name: 'Повторить сохранение прогулки', exact: true })
  await expect(retry).toHaveAccessibleDescription(description)
  await retry.click()
  await expect(card.getByRole('status')).toHaveText('Прогулка отмечена')
  expect(attempts).toEqual([expect.objectContaining({ day, walked: true }), attempts[0]])
  await date.fill('2000-02-29')
  await expect(markDay).toHaveAttribute('datetime', '2000-02-29')
  await expect(mark).toHaveAccessibleDescription('День по Москве: 29.02.2000.')
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  await date.fill(day)
  await expect(card.getByRole('status')).toHaveText('Прогулка отмечена')
  const clear = card.getByRole('button', { name: 'Снять отметку прогулки', exact: true })
  await expect(clear).toHaveAccessibleDescription(description)
  await clear.click()
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  expect(attempts[2]).toMatchObject({ day, walked: false })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('reloads a conflicted revision without retrying a write and keeps other habits usable', async ({ page }) => {
  const { date, card } = await openHabits(page)
  const day = '2001-02-28'
  let failRead = true
  let conflict = true
  let writes = 0
  await page.route('**/api/activity/walk**', async route => {
    if (route.request().method() === 'GET') {
      if (!failRead || new URL(route.request().url()).searchParams.get('day') !== day) return route.continue()
      failRead = false
      return route.fulfill({ status: 503 })
    }
    writes++
    if (!conflict) return route.continue()
    conflict = false
    return route.fulfill({ status: 409, json: { code: 'revision_conflict' } })
  })
  await date.fill(day)
  await expect(card.getByRole('alert')).toHaveText('Не удалось загрузить отметку прогулки.')
  await expect(page.getByRole('button', { name: 'Добавить привычку' })).toBeEnabled()
  await expect(date).toBeEnabled()
  await card.getByRole('button', { name: 'Повторить загрузку прогулки' }).click()
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  await card.getByRole('button', { name: 'Отметить прогулку', exact: true }).click()
  await expect(card.getByRole('alert')).toContainText('Отметка прогулки изменилась')
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  expect(writes).toBe(1)
  await expect(date).toBeEnabled()
  await card.getByRole('button', { name: 'Отметить прогулку', exact: true }).click()
  await expect(card.getByRole('status')).toHaveText('Прогулка отмечена')
  await card.getByRole('button', { name: 'Снять отметку прогулки' }).click()
  await expect(card.getByRole('status')).toHaveText('Нет записи')
})

test('shows only marked days in the selected week and updates after marking or clearing', async ({ page }) => {
  const { date, card } = await openHabits(page)
  const day = '2006-01-03'
  await date.fill(day)
  const summary = card.getByRole('region', { name: 'Сводка активности', exact: true })
  const toggle = summary.getByRole('button', { name: 'Сводка активности', exact: true })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(summary.getByRole('group', {name:'Итоги прогулок'}).getByRole('status')).toHaveText('Дней с прогулкой: 0')
  await expect(summary).toContainText('28.12.2005')
  await expect(summary).toContainText('03.01.2006')

  // Keep the summary open; changing a mark or the date must refresh it.
  await card.getByRole('button', { name: 'Отметить прогулку', exact: true }).click()
  await expect(summary.getByRole('group', {name:'Итоги прогулок'}).getByRole('status')).toHaveText('Дней с прогулкой: 1')
  await date.fill('2006-01-02')
  await expect(summary.getByRole('group', {name:'Итоги прогулок'}).getByRole('status')).toHaveText('Дней с прогулкой: 0')
  await expect(summary).toContainText('02.01.2006')
  await date.fill(day)
  await expect(summary.getByRole('group', {name:'Итоги прогулок'}).getByRole('status')).toHaveText('Дней с прогулкой: 1')
  await card.getByRole('button', { name: 'Снять отметку прогулки' }).click()
  await expect(summary.getByRole('group', {name:'Итоги прогулок'}).getByRole('status')).toHaveText('Дней с прогулкой: 0')
})

test('retries unavailable weekly summary separately without reporting a false zero', async ({ page }) => {
  const { date, card } = await openHabits(page)
  await date.fill('2006-02-03')
  let reads = 0
  await page.route('**/api/activity/walk/summary?*', async route => {
    reads++
    if (reads === 1) return route.fulfill({ status: 503 })
    return route.continue()
  })
  const summary = card.getByRole('region', { name: 'Сводка активности', exact: true })
  await summary.getByRole('button', { name: 'Сводка активности', exact: true }).click()
  await expect(summary.getByRole('group', {name:'Итоги прогулок'}).getByRole('alert')).toHaveText('Не удалось загрузить сводку прогулок.')
  await expect(summary.getByText('Дней с прогулкой: 0', { exact: true })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Отметить прогулку', exact: true })).toBeEnabled()
  await summary.getByRole('button', { name: 'Повторить загрузку сводки прогулок' }).click()
  await expect(summary.getByRole('group', {name:'Итоги прогулок'}).getByRole('status')).toHaveText('Дней с прогулкой: 0')
  expect(reads).toBe(2)
})

test('creates all three kinds of exercise, cancels a draft, and leaves the day unmarked', async ({ page }, testInfo) => {
  const { card: walk } = await openHabits(page)
  const exercises = page.getByRole('region', { name: 'Упражнения', exact: true })
  const add = exercises.getByRole('button', { name: 'Добавить упражнение' })
  const name = exercises.getByLabel('Название упражнения')
  const kind = exercises.getByLabel('Способ учёта')
  const save = exercises.getByRole('button', { name: 'Сохранить упражнение', exact: true })
  const list = async () => await page.evaluate(async () => await (await fetch('/api/activity/exercises')).json()) as
    { name: string; kind: string }[]
  const title = `Проверка ${testInfo.project.name}`
  const before = await list()
  await expect(walk.getByRole('status')).toHaveText('Нет записи')
  await add.click()
  await expect(name).toBeFocused()
  await name.fill(`Черновик ${title}`)
  await kind.selectOption('time')
  await exercises.getByRole('button', { name: 'Отмена', exact: true }).click()
  await expect(add).toBeFocused()
  expect(await list()).toEqual(before)
  for (const mode of ['repetitions', 'time', 'check'] as const) {
    await add.click()
    await expect(name).toHaveValue('')
    await expect(kind).toHaveValue('repetitions')
    await name.fill(`   ${title} ${mode}   `)
    await kind.selectOption(mode)
    await save.click()
    await expect(exercises.getByText('Упражнение добавлено.', { exact: true })).toBeVisible()
    const row = exercises.getByRole('list', { name: 'Сохранённые упражнения' })
      .getByRole('listitem').filter({ has: page.getByText(`${title} ${mode}`, { exact: true }) })
    await expect(row).toContainText({ repetitions: 'Повторения', time: 'Время', check: 'Отметка' }[mode])
  }
  expect((await list()).filter(row => row.name.startsWith(title)).map(row => [row.name, row.kind])).toEqual(
    ['repetitions', 'time', 'check'].map(mode => [`${title} ${mode}`, mode]),
  )
  await expect(walk.getByRole('status')).toHaveText('Нет записи')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('replays an exercise save with the same operation after the server saves but the response is lost', async ({ page }, testInfo) => {
  const { date } = await openHabits(page)
  const exercises = page.getByRole('region', { name: 'Упражнения', exact: true })
  const title = `Повтор ${testInfo.project.name}`
  const attempts: unknown[] = []
  await page.route(/\/api\/activity\/exercises$/, async route => {
    if (route.request().method() !== 'POST') return route.continue()
    attempts.push(route.request().postDataJSON())
    if (attempts.length !== 1) return route.continue()
    const applied = await route.fetch()
    expect(applied.ok()).toBe(true)
    await route.abort('failed')
  })
  await exercises.getByRole('button', { name: 'Добавить упражнение' }).click()
  await exercises.getByLabel('Название упражнения').fill('   ')
  await exercises.getByRole('button', { name: 'Сохранить упражнение', exact: true }).click()
  await expect(exercises.getByRole('alert')).toContainText('от 1 до 120')
  expect(attempts).toEqual([])
  await exercises.getByLabel('Название упражнения').fill(title)
  await exercises.getByLabel('Способ учёта').selectOption('check')
  await exercises.getByRole('button', { name: 'Сохранить упражнение', exact: true }).click()
  await expect(exercises.getByRole('alert')).toContainText('Не удалось подтвердить')
  await expect(exercises.getByLabel('Название упражнения')).toBeDisabled()
  await expect(exercises.getByLabel('Способ учёта')).toBeDisabled()
  await expect(exercises.getByRole('button', { name: 'Отмена', exact: true })).toBeDisabled()
  await expect(date).toBeEnabled()
  await date.fill('2008-02-29')
  await exercises.getByRole('button', { name: 'Повторить сохранение упражнения' }).click()
  await expect(exercises.getByText('Упражнение добавлено.', { exact: true })).toBeVisible()
  expect(attempts).toEqual([expect.objectContaining({ name: title, kind: 'check' }), attempts[0]])
  const count = await page.evaluate(async name => {
    const rows: { name: string }[] = await (await fetch('/api/activity/exercises')).json()
    return rows.filter(row => row.name === name).length
  }, title)
  expect(count).toBe(1)
  await expect(exercises.getByRole('list', { name: 'Сохранённые упражнения' })
    .getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) })).toHaveCount(1)
})

test('exercise catalog distinguishes loading, failure and empty; retry only reads', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  let release!: () => void
  const allowed = new Promise<void>(resolve => { release = resolve })
  const requests: string[] = []
  await page.route(/\/api\/activity\/exercises$/, async route => {
    requests.push(route.request().method())
    if (requests.length === 1) {
      await allowed
      return route.fulfill({ status: 503 })
    }
    return route.fulfill({ json: [] })
  })
  const { date } = await openHabits(page)
  const catalog = page.getByRole('region', { name: 'Каталог упражнений', exact: true })
  const jump = catalog.getByRole('button', { name: 'К форме упражнения', exact: true })
  const writes: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) {
      writes.push(request.method())
    }
  })
  try {
    await expect(jump).toHaveCount(0)
    await expect(catalog.getByRole('status')).toHaveText('Загружаем упражнения…')
    await expect(catalog.getByText('Упражнений пока нет.')).toHaveCount(0)
  } finally { release() }
  await expect(catalog.getByRole('alert')).toHaveText('Не удалось загрузить каталог упражнений.')
  await expect(catalog.getByRole('list')).toHaveCount(0)
  await expect(jump).toHaveCount(0)
  await expect(date).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Добавить упражнение' })).toBeEnabled()
  await catalog.getByRole('button', { name: 'Повторить загрузку упражнений' }).click()
  await expect(catalog.getByRole('status')).toHaveText('Упражнений пока нет.')
  await expect(catalog.getByRole('heading', { name: 'Каталог упражнений' })).toBeFocused()
  await expect(catalog.getByRole('alert')).toHaveCount(0)
  await date.fill('2008-07-26')
  const routines = page.getByRole('region', { name: 'Комплексы упражнений' })
  await routines.getByRole('button', { name: 'Создать комплекс', exact: true }).click()
  const draft = routines.getByLabel('Название комплекса', { exact: true })
  await draft.fill('Несохранённый комплекс')
  const name = page.getByLabel('Название упражнения', { exact: true })
  const kind = page.getByLabel('Способ учёта', { exact: true })
  await expect(name).toBeHidden()
  await expect(jump).toHaveAttribute('aria-expanded', 'false')
  const activate = async () => {
    if (info.project.name === 'phone') await jump.tap()
    else await jump.press('Enter')
  }
  await activate()
  await expect(jump).toHaveAttribute('aria-expanded', 'true')
  await expect(name).toBeFocused()
  await expect(name).toBeInViewport()
  await name.fill('Первое упражнение')
  await kind.selectOption('time')
  await activate()
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('Первое упражнение')
  await expect(kind).toHaveValue('time')
  await expect(draft).toHaveValue('Несохранённый комплекс')
  await expect(date).toHaveValue('2008-07-26')
  await page.keyboard.press('Tab')
  await expect(kind).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Сохранить упражнение', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  const cancel = page.getByRole('button', { name: 'Отмена', exact: true })
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(name).toBeHidden()
  await expect(jump).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('button', { name: 'Добавить упражнение', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(jump).toBeFocused()
  await expect(catalog.getByRole('status')).toHaveText('Упражнений пока нет.')
  await expect(catalog.getByRole('list')).toHaveCount(0)

  await page.keyboard.press('Enter')
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('')
  await expect(kind).toHaveValue('repetitions')
  await expect(draft).toHaveValue('Несохранённый комплекс')
  await expect(date).toHaveValue('2008-07-26')
  expect(requests).toEqual(['GET', 'GET'])
  expect(writes).toEqual([])
})

test('renames from the catalog without overwriting a newer title or duplicating a saved rename', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const { date, card } = await openHabits(page)
  await date.fill('2008-03-02')
  const oldName = `До правки ${testInfo.project.name}`
  const newerName = `Из другой вкладки ${testInfo.project.name}`
  const newName = (testInfo.project.name === 'phone' ? 'Я' : 'Ж').repeat(120)
  const exercises = page.getByRole('region', { name: 'Упражнения', exact: true })
  const catalog = exercises.getByRole('region', { name: 'Каталог упражнений', exact: true })
  const edit = catalog.getByRole('button', { name: `Переименовать: ${oldName}`, exact: true })

  await exercises.getByRole('button', { name: 'Добавить упражнение' }).click()
  await exercises.getByLabel('Название упражнения').fill(oldName)
  await exercises.getByLabel('Способ учёта').selectOption('time')
  await exercises.getByRole('button', { name: 'Сохранить упражнение', exact: true }).click()
  await edit.click()
  const input = catalog.getByLabel('Новое название')
  const save = catalog.getByRole('button', { name: 'Сохранить название', exact: true })
  await expect(input).toHaveValue(oldName)
  await expect(input).toBeFocused()
  await input.fill('Не сохранять')
  await catalog.getByRole('button', { name: 'Отменить переименование' }).click()
  await expect(edit).toBeVisible()
  await edit.click()
  await expect(input).toHaveValue(oldName)

  const list = async () => await (await page.request.get('/api/activity/exercises')).json() as
    { id: string; name: string; kind: string; revision: number }[]
  const exercise = (await list()).find(row => row.name === oldName)!
  expect(exercise).toBeDefined()
  const path = `/api/activity/exercises/${exercise.id}/name`
  const { csrf_token } = await (await page.request.get('/api/auth/csrf')).json()
  const changed = await page.request.put(path, {
    headers: { Origin: 'https://localhost:5173', 'X-CSRF-Token': csrf_token },
    data: { operation_id: crypto.randomUUID(), expected_revision: 1, name: newerName },
  })
  expect(changed.ok()).toBe(true)

  const attempts: unknown[] = []
  await page.route(`**${path}`, async route => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length !== 2) return route.continue()
    expect((await route.fetch()).ok()).toBe(true)
    await route.abort('failed')
  })
  await input.fill(newName)
  await save.click()
  await expect(catalog.getByText(`Текущее название: ${newerName}`)).toBeVisible()
  await expect(input).toHaveValue(newName)
  await expect(save).toBeDisabled()
  expect((await list()).find(row => row.id === exercise.id)?.name).toBe(newerName)
  await catalog.getByRole('button', { name: 'Продолжить с текущей версией' }).click()
  expect(attempts).toHaveLength(1)
  await save.click()
  await expect(catalog.getByRole('alert')).toHaveText('Не удалось подтвердить сохранение. Повторите тот же запрос.')
  await expect(input).toBeDisabled()
  await catalog.getByRole('button', { name: 'Повторить переименование' }).click()
  await expect(catalog.getByText('Название упражнения изменено.')).toBeVisible()
  expect(attempts).toEqual([
    expect.objectContaining({ expected_revision: 1, name: newName }),
    expect.objectContaining({ expected_revision: 2, name: newName }),
    attempts[1],
  ])
  expect((await list()).find(row => row.id === exercise.id)).toMatchObject({
    name: newName, kind: 'time', revision: 3,
  })
  await expect(catalog.getByRole('button', { name: `Переименовать: ${newName}`, exact: true })).toBeVisible()
  await expect(date).toHaveValue('2008-03-02')
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('switches the walk period, retries the selected range and keeps the selected day writable', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 720 })
  const { date, card } = await openHabits(page)
  const day = '2006-04-04'
  const earlier = '2006-03-07'
  const mark = card.getByRole('button', { name: 'Отметить прогулку', exact: true })
  const clear = card.getByRole('button', { name: 'Снять отметку прогулки' })
  await date.fill(earlier)
  await mark.click()
  await expect(clear).toBeEnabled()
  await date.fill(day)
  await expect(mark).toBeEnabled()

  let monthlyReads = 0
  let writes = 0
  await page.route(/\/api\/activity\/walk$/, async route => {
    if (route.request().method() === 'PUT') writes++
    await route.continue()
  })
  await page.route('**/api/activity/walk/summary?*', async route => {
    if (new URL(route.request().url()).searchParams.get('days') === '30' && ++monthlyReads === 1) {
      await route.fulfill({ status: 503 })
    } else await route.continue()
  })
  const summary = card.getByRole('region', { name: 'Сводка активности', exact: true })
  await summary.getByRole('button', { name: 'Сводка активности' }).click()
  const walks = summary.getByRole('group', { name: 'Итоги прогулок' })
  const week = summary.getByRole('button', { name: '7 дней', exact: true })
  const month = summary.getByRole('button', { name: '30 дней', exact: true })
  await expect(week).toHaveAttribute('aria-pressed', 'true')
  await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 0')
  await expect(summary.locator('time')).toHaveText(['29.03.2006', '04.04.2006'])

  await month.click()
  await expect(month).toHaveAttribute('aria-pressed', 'true')
  await expect(walks.getByRole('alert')).toHaveText('Не удалось загрузить сводку прогулок.')
  await expect(walks.getByText('Дней с прогулкой: 0', { exact: true })).toHaveCount(0)
  await expect(summary.locator('time')).toHaveText(['06.03.2006', '04.04.2006'])
  await expect(mark).toBeEnabled()
  await walks.getByRole('button', { name: 'Повторить загрузку сводки прогулок' }).click()
  await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 1')
  await expect(summary.locator('time')).toHaveText(['06.03.2006', '04.04.2006'])
  await expect(date).toHaveValue(day)
  expect(monthlyReads).toBe(2)
  expect(writes).toBe(0)

  await mark.click()
  await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 2')
  await clear.click()
  await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 1')
  await week.click()
  await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 0')
  expect(writes).toBe(2)

  await date.fill(earlier)
  await clear.click()
  await expect(mark).toBeEnabled()
})

test('filters only the exercise catalog by Cyrillic name and reevaluates renamed rows', async ({page},info) => {
  if (info.project.name==='phone') await page.setViewportSize({width:320,height:720})
  const {date,card}=await openHabits(page)
  const headers={Origin:'https://localhost:5173','X-CSRF-Token':(await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const name=`Подъём • ${info.project.name}`
  const plainE=`Подъем • ${info.project.name}`
  const other=`Выпады для поиска • ${info.project.name} ${'Д'.repeat(65)}`
  const renamed=`Ступенька • ${info.project.name}`
  const seed=async (name:string,kind:string)=>{
    const response=await page.request.post('/api/activity/exercises',{headers,data:{operation_id:crypto.randomUUID(),name,kind}})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const nameId=await seed(name,'time')
  await seed(plainE,'check')
  const otherId=await seed(other,'repetitions')
  await page.reload()
  await date.fill('2008-07-26')
  const catalog=page.getByRole('region',{name:'Каталог упражнений',exact:true})
  const search=catalog.getByRole('searchbox',{name:'Поиск упражнений по названию'})
  const rows=catalog.getByRole('list',{name:'Сохранённые упражнения'}).getByRole('listitem')
  await expect(search).toBeVisible()
  const clear=catalog.getByRole('button',{name:'Очистить поиск упражнений',exact:true})
  await expect(clear).toHaveCount(0)
  const count=catalog.getByText(/^Показано упражнений:/)
  const total=await rows.count()
  await expect(count).toHaveCount(0)
  const requests:string[]=[]
  let failRead=false
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  await page.route(/\/api\/activity\/(exercises|routines)(?:[/?].*)?$/,async route=>{
    requests.push(route.request().method())
    if(failRead && route.request().method()==='GET' && new URL(route.request().url()).pathname==='/api/activity/exercises'){
      await gate
      return route.fulfill({status:503,json:{}})
    }
    return route.continue()
  })
  const spelling=`  ПОДЪЕ\u0308М • ${info.project.name.toUpperCase()}  `
  for (const [query, expected] of [[spelling,name],[name.toUpperCase(),name],[plainE.toUpperCase(),plainE]]) {
    await search.fill(query)
    await expect(rows.locator('strong')).toHaveText([expected])
    await expect(count).toHaveText(`Показано упражнений: 1 из ${total}`)
  }
  const routines=page.getByRole('region',{name:'Комплексы упражнений'})
  await routines.getByRole('button',{name:'Создать комплекс',exact:true}).click()
  const compose=routines.getByRole('form',{name:'Новый комплекс'})
  const picker=compose.getByLabel('Упражнение из каталога')
  const draftTitle=compose.getByLabel('Название комплекса')
  await draftTitle.fill('Черновик без сохранения')
  await picker.selectOption(otherId)
  await expect(picker.locator('option:checked')).toContainText(other)
  await compose.getByRole('button',{name:'Добавить в комплекс',exact:true}).click()
  const draftRows=compose.getByRole('list',{name:'Состав нового комплекса'}).getByRole('listitem')
  const plan=draftRows.first().getByRole('textbox')
  await plan.fill('12')
  await picker.selectOption(nameId)

  async function checkReset() {
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('')
    await expect(clear).toHaveCount(0)
    await expect(count).toHaveCount(0)
    await expect(rows.filter({hasText:other})).toBeVisible()
    await expect(rows.filter({hasText:name})).toBeVisible()
    await expect(picker).toHaveValue(nameId)
    await expect(draftTitle).toHaveValue('Черновик без сохранения')
    await expect(draftRows).toHaveCount(1)
    await expect(draftRows.first()).toContainText(other)
    await expect(plan).toHaveValue('12')
    await expect(date).toHaveValue('2008-07-26')
  }

  await search.fill('неттакогосовпадения')
  await expect(catalog.getByText('Упражнения не найдены.',{exact:true})).toBeVisible()
  await expect(count).toHaveText(`Показано упражнений: 0 из ${total}`)
  await expect(catalog.getByRole('button', { name: 'К форме упражнения', exact: true })).toHaveCount(0)
  await search.press('Tab')
  await expect(clear).toBeFocused()
  await page.keyboard.press('Enter')
  await checkReset()

  await search.fill('   ')
  await expect(count).toHaveCount(0)
  await expect(rows.filter({hasText:name})).toBeVisible()
  await expect(rows.filter({hasText:other})).toBeVisible()
  await clear.click()
  await checkReset()
  expect(requests).toEqual([])
  await compose.getByRole('button',{name:'Отменить создание комплекса'}).click()

  await search.fill(spelling)
  await catalog.getByRole('button',{name:`Переименовать: ${name}`,exact:true}).click()
  await catalog.getByLabel('Новое название').fill(renamed)
  failRead=true
  await catalog.getByRole('button',{name:'Сохранить название',exact:true}).click()
  try {
    await expect(catalog.getByText('Загружаем упражнения…',{exact:true})).toBeVisible()
    await expect(count).toHaveCount(0)
  } finally {release()}
  await expect(catalog.getByRole('alert')).toHaveText('Не удалось загрузить каталог упражнений.')
  await expect(count).toHaveCount(0)
  failRead=false
  await catalog.getByRole('button',{name:'Повторить загрузку упражнений',exact:true}).click()
  await expect(count).toHaveText(`Показано упражнений: 0 из ${total}`)
  await expect(catalog.getByText('Упражнения не найдены.',{exact:true})).toBeVisible()
  await expect(search).toHaveValue(spelling)
  await search.fill(plainE.toUpperCase())
  await expect(rows.locator('strong')).toHaveText([plainE])
  await search.fill(renamed.toUpperCase())
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText(renamed)
  await expect(count).toHaveText(`Показано упражнений: 1 из ${total}`)
  await expect(date).toHaveValue('2008-07-26')
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  expect(requests.filter(method=>method!=='GET')).toEqual(['PUT'])
  await search.fill('выпады для поиска')
  await expect(rows.filter({hasText:other})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

for (const firstRetry of ['walk', 'routines'] as const) {
  test(`keeps both Moscow totals independent when ${firstRetry} recovers first`, async ({page},info) => {
    const {date,card}=await openHabits(page)
    if (info.project.name==='phone') await page.setViewportSize({width:320,height:720})
    const day='0001-01-03'
    const other='2004-03-01'
    await date.fill(day)
    let allowWalk=false
    let allowRoutines=false
    let writes=0
    const reads: string[]=[]
    await page.route(/\/api\/activity\//,async route=>{
      const url=new URL(route.request().url())
      if (route.request().method()!=='GET') writes++
      if (!url.pathname.endsWith('/summary')) return route.continue()
      const walk=url.pathname.includes('/walk/')
      reads.push(`${walk ? 'walk' : 'routines'}/${url.searchParams.get('days')}/${url.searchParams.get('end')}`)
      if (walk ? !allowWalk : !allowRoutines) return route.fulfill({status:503})
      if (walk) return route.continue()
      await route.fulfill({json:{
        start:'2004-02-01',end:other,completions:2,completions_with_minutes:1,total_minutes:12,
      }})
    })

    const summary=card.getByRole('region',{name:'Сводка активности',exact:true})
    const walks=summary.getByRole('group',{name:'Итоги прогулок',exact:true})
    const routines=summary.getByRole('group',{name:'Итоги комплексов',exact:true})
    const dates=summary.locator('time')
    await summary.getByRole('button',{name:'Сводка активности',exact:true}).click()
    await expect(walks.getByRole('alert')).toBeVisible()
    await expect(routines.getByRole('alert')).toBeVisible()
    await expect(dates).toHaveText(['01.01.0001','03.01.0001'])

    await summary.getByRole('button',{name:'30 дней',exact:true}).click()
    await date.fill(other)
    await expect(dates).toHaveText(['01.02.2004','01.03.2004'])
    await expect(walks.getByRole('alert')).toBeVisible()
    await expect(routines.getByRole('alert')).toBeVisible()
    await expect(walks.getByText('Дней с прогулкой:',{exact:false})).toHaveCount(0)
    await expect(routines.getByText('Выполнено комплексов:',{exact:false})).toHaveCount(0)

    const before=reads.length
    const walkTotal=walks.getByRole('status').filter({hasText:'Дней с прогулкой: 0'})
    const routineTotal=routines.getByText('Выполнено комплексов: 2',{exact:true})
    const minutes=routines.getByText('Записано: 12 мин (для 1 из 2 выполнений)',{exact:true})
    const retryWalk=walks.getByRole('button',{name:'Повторить загрузку сводки прогулок',exact:true})
    const retryRoutines=routines.getByRole('button',{name:'Повторить загрузку сводки комплексов',exact:true})
    const order=firstRetry==='walk' ? ['walk','routines'] : ['routines','walk']
    for (const [step, kind] of order.entries()) {
      if (kind==='walk') {
        allowWalk=true
        await retryWalk.click()
        await expect(walkTotal).toBeVisible()
      } else {
        allowRoutines=true
        await retryRoutines.click()
        await expect(routineTotal).toBeVisible()
        await expect(minutes).toBeVisible()
      }
      if (!allowWalk) {
        await expect(walks.getByRole('alert')).toBeVisible()
        await expect(walkTotal).toHaveCount(0)
      }
      if (!allowRoutines) {
        await expect(routines.getByRole('alert')).toBeVisible()
        await expect(routineTotal).toHaveCount(0)
      }
      expect(reads.slice(before)).toEqual(order.slice(0,step+1).map(group=>`${group}/30/${other}`))
    }
    await expect(walkTotal).toBeVisible()
    await expect(routineTotal).toBeVisible()
    await expect(minutes).toBeVisible()
    await expect(dates).toHaveText(['01.02.2004','01.03.2004'])
    await expect(date).toHaveValue(other)
    await expect(card.getByRole('button',{name:'Отметить прогулку',exact:true})).toBeEnabled()
    expect(writes).toBe(0)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  })
}

test('keeps large activity totals and the retry readable at 320 pixels with enlarged text', async ({page}) => {
  await page.setViewportSize({width:320,height:760})
  const {date,card}=await openHabits(page)
  const day='1983-07-31'
  await date.fill(day)
  const summary=card.getByRole('region',{name:'Сводка активности',exact:true})
  const totals=summary.getByRole('group',{name:'Итоги комплексов',exact:true})
  const walks=summary.getByRole('group',{name:'Итоги прогулок',exact:true})
  const retry=walks.getByRole('button',{name:'Повторить загрузку сводки прогулок',exact:true})
  const minutes=totals.getByText('Записано: 14400000 мин (для 10000 из 10000 выполнений)',{exact:true})
  const writes:string[]=[]
  const walkReads:string[]=[]
  const routineReads:string[]=[]
  page.on('request',req=>{
    if (new URL(req.url()).pathname.startsWith('/api/') && !['GET','HEAD'].includes(req.method())) writes.push(req.method())
  })
  let walkAvailable=false
  await page.route(/\/api\/activity\/(walk|routine-completions)\/summary\?/,async route=>{
    const url=new URL(route.request().url())
    const days=url.searchParams.get('days')
    expect(url.searchParams.get('end')).toBe(day)
    if (url.pathname.endsWith('/walk/summary')) {
      walkReads.push(days ?? '')
      return walkAvailable ? route.continue() : route.fulfill({status:503})
    }
    routineReads.push(days ?? '')
    await route.fulfill({json:{
      start:days==='30'?'1983-07-02':'1983-07-25',end:day,
      completions:10000,completions_with_minutes:10000,total_minutes:14400000,
    }})
  })

  await summary.getByRole('button',{name:'Сводка активности',exact:true}).click()
  await expect(minutes).toBeVisible()
  await expect(walks.getByRole('alert')).toBeVisible()
  await summary.getByRole('button',{name:'30 дней',exact:true}).click()
  await expect(summary.locator('time')).toHaveText(['02.07.1983','31.07.1983'])
  await expect(minutes).toBeVisible()
  await expect(walks.getByRole('alert')).toBeVisible()
  const originalFont=await minutes.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))
  await page.evaluate(()=>{ document.documentElement.style.fontSize='200%' })
  expect(await minutes.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(originalFont*2)

  for (const element of [minutes,retry]) {
    expect(await element.evaluate(el=>{
      const range=document.createRange()
      range.selectNodeContents(el)
      const box=el.getBoundingClientRect()
      const textRects=[...range.getClientRects()].filter(rect=>rect.width>0)
      return textRects.length>0 && textRects.every(rect=>
        rect.left>=Math.max(0,box.left)-1 && rect.right<=Math.min(innerWidth,box.right)+1)
    })).toBe(true)
  }
  expect(await retry.evaluate(el=>el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)

  walkAvailable=true
  await retry.press('Enter')
  await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 0')
  await expect(minutes).toBeVisible()
  await expect(date).toHaveValue(day)
  await expect(summary.locator('time')).toHaveText(['02.07.1983','31.07.1983'])
  expect(routineReads).toEqual(['7','30'])
  expect(walkReads).toEqual(['7','30','30'])
  expect(writes).toEqual([])
})
