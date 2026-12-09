import { expect, test, type Page } from '@playwright/test'

test('builds an ordered routine on a phone, retries the same save, and never marks the day', async ({page}, testInfo) => {
  if (testInfo.project.name === 'phone') await page.setViewportSize({width:320,height:720})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', {name:'Войти',exact:true}).click()
  const date = page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  const headers = {Origin:'https://localhost:5173', 'X-CSRF-Token':(await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const name = `Стартовый комплекс ${testInfo.project.name}`
  const exercises: {id:string; name:string}[] = []
  for (const [label, kind] of [['Выпады','repetitions'],['Планка','time'],['Растяжка','check']]) {
    const title = `${label} ${testInfo.project.name}`
    const response = await page.request.post('/api/activity/exercises', {headers, data:{
      name:title, kind, operation_id:crypto.randomUUID(),
    }})
    expect(response.ok()).toBe(true)
    exercises.push({id:(await response.json()).result_id,name:title})
  }
  await page.reload()
  await date.fill('2008-03-07')
  const region = page.getByRole('region',{name:'Комплексы упражнений'})
  const start = region.getByRole('button',{name:'Создать комплекс'})
  const form = region.getByRole('form',{name:'Новый комплекс'})
  const title = form.getByLabel('Название комплекса')
  const select = form.getByLabel('Упражнение из каталога')
  const add = form.getByRole('button',{name:'Добавить в комплекс',exact:true})
  const save = form.getByRole('button',{name:'Сохранить комплекс',exact:true})
  const list = form.getByRole('list',{name:'Состав нового комплекса'})
  await start.click()
  await expect(title).toBeFocused()
  await title.fill('Отменённый черновик')
  await select.selectOption(exercises[0].id)
  await add.click()
  await form.getByRole('button',{name:'Отменить создание комплекса'}).click()
  await expect(start).toBeFocused()
  await start.click()
  await expect(title).toHaveValue('')
  await expect(list).toHaveCount(0)

  const attempts: unknown[] = []
  await page.route('**/api/activity/routines', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    attempts.push(route.request().postDataJSON())
    if (attempts.length !== 1) return route.continue()
    const applied = await route.fetch()
    expect(applied.ok()).toBe(true)
    await route.abort('failed')
  })
  await title.fill(name)
  await save.click()
  await expect(form.getByRole('alert')).toHaveText('Добавьте от 1 до 100 упражнений.')
  for (const exercise of [exercises[1],exercises[0],exercises[2],exercises[0]]) {
    await select.selectOption(exercise.id)
    await add.click()
  }
  await form.getByRole('button',{name:'Убрать упражнение 4 из комплекса'}).click()
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await expect(form.getByLabel('План 3', {exact:false})).toHaveCount(0)
  await form.getByLabel('План 1 (сек, необязательно)').fill('0')
  await save.click()
  await expect(form.getByRole('alert')).toContainText('целое число')
  expect(attempts).toEqual([])
  await form.getByLabel('План 1 (сек, необязательно)').fill('40')
  await save.click()
  await expect(form.getByRole('alert')).toContainText('Не удалось подтвердить')
  await expect(title).toBeDisabled()
  await expect(date).toBeEnabled()
  await date.fill('2008-03-08')
  await form.getByRole('button',{name:'Повторить сохранение комплекса'}).click()
  await expect(region.getByText('Комплекс сохранён.', {exact:true})).toBeVisible()
  expect(attempts).toEqual([expect.objectContaining({name,items:[
    {exercise_id:exercises[1].id,planned_count:40},
    {exercise_id:exercises[0].id,planned_count:null},
    {exercise_id:exercises[2].id,planned_count:null},
  ]}),attempts[0]])
  await expect(date).toHaveValue('2008-03-08')
  await expect(page.getByRole('region',{name:'Прогулка',exact:true}).getByRole('status')).toHaveText('Нет записи')
  await page.reload()
  await region.getByText(name,{exact:true}).click()
  const saved = region.getByRole('list',{name:'Сохранённые комплексы'}).getByRole('listitem').filter({hasText:name})
  await expect(saved).toHaveCount(1)
  await expect(saved.getByRole('list',{name:'Состав комплекса'}).getByRole('listitem')).toHaveText([
    `${exercises[1].name} · 40 сек`, exercises[0].name, exercises[2].name,
  ])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('reorders saved exercises with keyboard or touch without writing a discarded draft', async ({page}, testInfo) => {
  const {name, entries, headers, id} = await seedRoutineOrder(page, testInfo.project.name, 'Порядок')
  const card = page.getByRole('list', {name:'Сохранённые комплексы'})
    .getByRole('listitem').filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const edit = card.getByRole('button',{name:'Изменить порядок',exact:true})
  const form = card.getByRole('form',{name:'Порядок упражнений',exact:true})
  const draft = form.getByRole('list',{name:'Черновик порядка'}).getByRole('listitem')
  const original = [`${entries[0].name} · 30 сек`,entries[1].name,`${entries[0].name} · 12 сек`]
  const attempts: unknown[] = []
  await page.route(`**/api/activity/routines/${id}/items`, async route => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length !== 1) return route.continue()
    expect((await route.fetch()).ok()).toBe(true)
    await route.abort('failed')
  })
  await edit.click()
  await expect(form.getByRole('heading')).toBeFocused()
  await expect(draft.locator('strong')).toHaveText(original)
  await expect(draft.nth(0).getByRole('button',{name:/вверх/})).toBeDisabled()
  await expect(draft.nth(2).getByRole('button',{name:/вниз/})).toBeDisabled()
  const up = draft.nth(1).getByRole('button',{name:/вверх/})
  if (testInfo.project.name === 'phone') await up.tap()
  else { await up.focus(); await up.press('Enter') }
  await expect(draft.nth(0)).toContainText(entries[1].name)
  await expect(draft.nth(0).getByRole('button',{name:/вниз/})).toBeFocused()
  await form.getByRole('button',{name:'Отменить правку порядка'}).click()
  await expect(edit).toBeFocused()
  expect(attempts).toEqual([])
  await edit.click()
  await expect(draft.locator('strong')).toHaveText(original)
  await draft.nth(2).getByRole('button',{name:/вверх/}).click()
  await draft.nth(1).getByRole('button',{name:/вверх/}).click()
  await expect(draft.nth(0)).toContainText('12 сек')
  await expect(draft.nth(0).getByRole('button',{name:/вниз/})).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await form.getByRole('button',{name:'Сохранить порядок',exact:true}).click()
  await expect(form.getByRole('alert')).toContainText('Не удалось подтвердить')
  await expect(draft.nth(0).getByRole('button',{name:/вниз/})).toBeDisabled()
  await form.getByRole('button',{name:'Повторить сохранение порядка'}).click()
  await expect(page.getByText('Порядок упражнений сохранён.',{exact:true})).toBeVisible()
  expect(attempts).toEqual([expect.objectContaining({expected_revision:1,items:[
    {exercise_id:entries[0].id,planned_count:12},
    {exercise_id:entries[0].id,planned_count:30},
    {exercise_id:entries[1].id,planned_count:null},
  ]}),attempts[0]])
  const stored = ((await (await page.request.get('/api/activity/routines',{headers})).json()) as
    {id:string;revision:number}[]).find(row => row.id===id)
  expect(stored?.revision).toBe(2)
  await page.reload()
  await card.getByText(name,{exact:true}).click()
  await expect(card.getByRole('list',{name:'Состав комплекса'}).getByRole('listitem')).toHaveText([
    original[2],original[0],original[1],
  ])
})

test('keeps stale routine draft visible without overwriting a newer edit', async ({page}, testInfo) => {
  const {name, entries, headers, id, items} = await seedRoutineOrder(page, testInfo.project.name, 'Конфликт')
  const card = page.getByRole('list', {name:'Сохранённые комплексы'})
    .getByRole('listitem').filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  await card.getByRole('button',{name:'Изменить порядок',exact:true}).click()
  const form = card.getByRole('form',{name:'Порядок упражнений',exact:true})
  const draft = form.getByRole('list',{name:'Черновик порядка'}).getByRole('listitem')
  await draft.nth(1).getByRole('button',{name:/вверх/}).click()
  const updates: unknown[] = []
  const path = `/api/activity/routines/${id}/items`
  expect((await page.request.put(path,{headers,data:{
    operation_id:crypto.randomUUID(),expected_revision:1,items:items.slice().reverse(),
  }})).ok()).toBe(true)
  await page.route(`**${path}`, async route => {
    updates.push(route.request().postDataJSON())
    await route.continue()
  })
  await form.getByRole('button',{name:'Сохранить порядок',exact:true}).click()
  await expect(form.getByRole('alert')).toContainText('Обновите список')
  await expect(draft.first()).toContainText(entries[1].name)
  await expect(form.getByRole('button',{name:'Сохранить порядок',exact:true})).toBeDisabled()
  await form.getByRole('button',{name:'Закрыть черновик и обновить список'}).click()
  await expect(form).toHaveCount(0)
  await card.getByText(name,{exact:true}).click()
  await expect(card.getByRole('list',{name:'Состав комплекса'}).getByRole('listitem')).toHaveText([
    `${entries[0].name} · 12 сек`,entries[1].name,`${entries[0].name} · 30 сек`,
  ])
  expect(updates).toHaveLength(1)
})

async function seedRoutineOrder(page: Page, device: string, label: string) {
  if (device === 'phone') await page.setViewportSize({width:320,height:720})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  await expect(page.getByLabel('День по Москве:')).toBeVisible()
  const headers = {Origin:'https://localhost:5173',
    'X-CSRF-Token':(await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const entries = []
  for (const [prefix, kind] of [['Планка','time'],['Растяжка','check']]) {
    const name = `${prefix} • ${label} ${device}`
    const response = await page.request.post('/api/activity/exercises',{headers,data:{
      operation_id:crypto.randomUUID(),name,kind,
    }})
    expect(response.ok()).toBe(true)
    entries.push({name,id:(await response.json()).result_id as string})
  }
  const name = `Комплекс • ${label} ${device}`
  const items = [
    {exercise_id:entries[0].id,planned_count:30},
    {exercise_id:entries[1].id,planned_count:null},
    {exercise_id:entries[0].id,planned_count:12},
  ]
  const response = await page.request.post('/api/activity/routines',{headers,data:{
    operation_id:crypto.randomUUID(),name,items,
  }})
  expect(response.ok()).toBe(true)
  await page.reload()
  return {name,entries,headers,items,id:(await response.json()).result_id as string}
}
