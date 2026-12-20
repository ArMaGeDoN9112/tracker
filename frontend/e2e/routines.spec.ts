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
  const token = crypto.randomUUID().slice(0,8)
  const name = `Стартовый комплекс ${testInfo.project.name} ${token}`
  const exercises: {id:string; name:string}[] = []
  for (const [label, kind] of [['Выпады','repetitions'],['Планка','time'],['Растяжка','check']]) {
    const title = `${label} ${testInfo.project.name} ${token}`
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
  const seconds = form.getByLabel('План 1 (секунды, необязательно)',{exact:true})
  const repetitions = form.getByLabel('План 2 (повторения, необязательно)',{exact:true})
  const planError = form.getByRole('alert')
  await seconds.fill('0')
  await repetitions.fill('1.5')
  await save.click()
  const secondsError = 'Позиция 1: укажите целое число секунд от 1 до 1 000 000 или оставьте поле пустым.'
  await expect(planError).toHaveText(secondsError)
  await expect(seconds).toHaveAccessibleDescription(secondsError)
  await expect(seconds).toBeFocused()
  await expect(seconds).toHaveAttribute('aria-invalid','true')
  await expect(repetitions).not.toHaveAttribute('aria-invalid','true')
  expect(attempts).toEqual([])

  await seconds.fill('40')
  await expect(repetitions).toHaveValue('1.5')
  await save.click()
  const repetitionsError = 'Позиция 2: укажите целое число повторений от 1 до 1 000 000 или оставьте поле пустым.'
  await expect(planError).toHaveText(repetitionsError)
  await expect(repetitions).toHaveAccessibleDescription(repetitionsError)
  await expect(seconds).toHaveValue('40')
  await expect(seconds).not.toHaveAttribute('aria-describedby', /routine-draft-plan-error/)
  await expect(repetitions).toBeFocused()
  await expect(repetitions).toHaveAttribute('aria-invalid','true')
  await expect(seconds).not.toHaveAttribute('aria-invalid','true')
  expect(attempts).toEqual([])

  await repetitions.fill('12')
  await save.click()
  await expect(form.getByRole('alert')).toContainText('Не удалось подтвердить')
  await expect(title).toBeDisabled()
  await expect(date).toBeEnabled()
  await date.fill('2008-03-08')
  await form.getByRole('button',{name:'Повторить сохранение комплекса'}).click()
  await expect(region.getByText('Комплекс сохранён.', {exact:true})).toBeVisible()
  expect(attempts).toEqual([expect.objectContaining({name,items:[
    {exercise_id:exercises[1].id,planned_count:40},
    {exercise_id:exercises[0].id,planned_count:12},
    {exercise_id:exercises[2].id,planned_count:null},
  ]}),attempts[0]])
  await expect(date).toHaveValue('2008-03-08')
  await expect(page.getByRole('region',{name:'Прогулка',exact:true}).getByRole('status')).toHaveText('Нет записи')
  await page.reload()
  await region.getByText(name,{exact:true}).click()
  const saved = region.getByRole('list',{name:'Сохранённые комплексы'}).getByRole('listitem').filter({hasText:name})
  await expect(saved).toHaveCount(1)
  await expect(saved.getByRole('list',{name:'Текущий состав комплекса',exact:true}).getByRole('listitem')).toHaveText([
    `${exercises[1].name} · 40 сек`, `${exercises[0].name} · 12 повт.`, exercises[2].name,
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
  await expect(card.getByRole('list',{name:'Текущий состав комплекса',exact:true}).getByRole('listitem')).toHaveText([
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
  await expect(card.getByRole('list',{name:'Текущий состав комплекса',exact:true}).getByRole('listitem')).toHaveText([
    `${entries[0].name} · 12 сек`,entries[1].name,`${entries[0].name} · 30 сек`,
  ])
  expect(updates).toHaveLength(1)
})

test('edits the plan by position, retries an uncertain save, and preserves the earlier snapshot', async ({page}, info) => {
  const {name, entries, headers, id} = await seedRoutineOrder(page, info.project.name, 'План позиции', true)
  const day = '2006-04-15'
  await page.getByLabel('День по Москве:').fill(day)
  expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day,
  }})).ok()).toBe(true)
  const card = page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const plan = card.getByRole('button',{name:'Изменить план',exact:true})
  const form = card.getByRole('form',{name:'План упражнений',exact:true})
  const save = form.getByRole('button',{name:'Сохранить план',exact:true})
  const first = form.getByLabel('План 1 (сек, необязательно)',{exact:true})
  const duplicate = form.getByLabel('План 3 (сек, необязательно)',{exact:true})
  const reps = form.getByLabel('План 4 (повт., необязательно)',{exact:true})
  const current = card.getByRole('list',{name:'Текущий состав комплекса',exact:true})
  const before = [`${entries[0].name} · 30 сек`,entries[1].name,`${entries[0].name} · 12 сек`,`${entries[2].name} · 8 повт.`]
  const attempts: unknown[] = []
  await page.route(`**/api/activity/routines/${id}/items`, async route => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length !== 1) return route.continue()
    expect((await route.fetch()).ok()).toBe(true)
    await route.abort('failed')
  })
  await plan.click()
  await expect(form.getByRole('heading')).toBeFocused()
  await expect(card.getByRole('button',{name:'Изменить порядок',exact:true})).toBeDisabled()
  await expect(form.getByRole('textbox')).toHaveCount(3)
  await expect(first).toHaveValue('30')
  await expect(duplicate).toHaveValue('12')
  await expect(reps).toHaveValue('8')
  await first.fill('030')
  await expect(save).toBeDisabled()
  await duplicate.fill('1000001')
  await save.click()
  await expect(form.getByRole('alert')).toContainText('целое число')
  await expect(duplicate).toBeFocused()
  await reps.fill('9')
  await form.getByRole('button',{name:'Отменить правку плана',exact:true}).click()
  await expect(plan).toBeFocused()
  expect(attempts).toEqual([])
  await expect(current.getByRole('listitem')).toHaveText(before)
  await plan.click()
  await expect(duplicate).toHaveValue('12')
  await duplicate.fill('')
  await reps.fill('13')
  await save.click()
  await expect(form.getByRole('alert')).toContainText('Не удалось подтвердить')
  await expect(duplicate).toBeDisabled()
  await form.getByRole('button',{name:'Повторить сохранение плана',exact:true}).click()
  await expect(page.getByText('План упражнений сохранён.',{exact:true})).toBeVisible()
  expect(attempts).toEqual([expect.objectContaining({expected_revision:1,items:[
    {exercise_id:entries[0].id,planned_count:30},
    {exercise_id:entries[1].id,planned_count:null},
    {exercise_id:entries[0].id,planned_count:null},
    {exercise_id:entries[2].id,planned_count:13},
  ]}),attempts[0]])
  await card.getByText(name,{exact:true}).click()
  await expect(current.getByRole('listitem')).toHaveText([before[0],before[1],entries[0].name,`${entries[2].name} · 13 повт.`])
  await card.getByText('Состав на момент выполнения',{exact:true}).click()
  await expect(card.getByRole('list',{name:'Состав на момент выполнения',exact:true}).getByRole('listitem')).toHaveText([
    `${entries[0].name} · Плановое время: 30 сек`,`${entries[1].name} · Отметка`,
    `${entries[0].name} · Плановое время: 12 сек`,`${entries[2].name} · Повторения · План: 8 повт.`,
  ])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('leaves a stale plan visible and loads the newer template without overwriting it', async ({page}, info) => {
  const {name, entries, headers, id, items} = await seedRoutineOrder(page, info.project.name, 'Конфликт плана')
  const card = page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  await card.getByRole('button',{name:'Изменить план',exact:true}).click()
  const form = card.getByRole('form',{name:'План упражнений',exact:true})
  const duplicate = form.getByLabel('План 3 (сек, необязательно)',{exact:true})
  await duplicate.fill('25')
  const path = `/api/activity/routines/${id}/items`
  expect((await page.request.put(path,{headers,data:{
    operation_id:crypto.randomUUID(),expected_revision:1,items:[{...items[0],planned_count:60},...items.slice(1)],
  }})).ok()).toBe(true)
  const save = form.getByRole('button',{name:'Сохранить план',exact:true})
  await save.click()
  await expect(form.getByRole('alert')).toContainText('Обновите список')
  await expect(duplicate).toHaveValue('25')
  await expect(duplicate).toBeDisabled()
  await expect(save).toBeDisabled()
  await form.getByRole('button',{name:'Закрыть черновик и обновить список',exact:true}).click()
  await expect(form).toHaveCount(0)
  await card.getByText(name,{exact:true}).click()
  await expect(card.getByRole('list',{name:'Текущий состав комплекса',exact:true}).getByRole('listitem')).toHaveText([
    `${entries[0].name} · 60 сек`,entries[1].name,`${entries[0].name} · 12 сек`,
  ])
})


test('appends a duplicate with its own plan without changing the saved completion', async ({page},info) => {
  const {name,id,items,entries,headers}=await seedRoutineOrder(page,info.project.name,`Добавление${'я'.repeat(85)}`)
  const day='2007-04-06'
  await page.getByLabel('День по Москве:').fill(day)
  expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day,
  }})).ok()).toBe(true)
  const card=page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  const summary=card.locator(':scope > summary')
  await expect(card).toHaveJSProperty('open',false)
  await expect(summary).toHaveAccessibleName(`${name} 3 упражнения`)
  await expect(summary.getByText('3 упражнения',{exact:true})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  if (info.project.name === 'phone') await summary.tap()
  else await summary.press('Enter')
  const current=card.getByRole('list',{name:'Текущий состав комплекса'}).getByRole('listitem')
  const edit=card.getByRole('button',{name:'Добавить упражнение',exact:true})
  const form=card.getByRole('form',{name:'Добавление упражнения'})
  const select=form.getByLabel('Упражнение из каталога')
  const count=form.getByLabel('План 4 (сек, необязательно)',{exact:true})
  const save=form.getByRole('button',{name:'Сохранить добавление',exact:true})
  const writes:unknown[]=[]
  await page.route(`**/api/activity/routines/${id}/items`,async route=>{
    writes.push(route.request().postDataJSON())
    await route.continue()
  })
  await edit.click()
  await expect(form.getByRole('heading')).toBeFocused()
  await expect(save).toBeDisabled()
  await select.selectOption(entries[0].id)
  await count.fill('20')
  await form.getByRole('button',{name:'Отменить добавление',exact:true}).click()
  await expect(edit).toBeFocused()
  await expect(current).toHaveCount(3)
  expect(writes).toEqual([])
  await expect(summary).toHaveAccessibleName(`${name} 3 упражнения`)

  await edit.click()
  await expect(select).toHaveValue('')
  await select.selectOption(entries[0].id)
  await count.fill('1000001')
  await save.click()
  await expect(form.getByRole('alert')).toContainText('целое число')
  await expect(count).toBeFocused()
  expect(writes).toEqual([])
  await count.fill('20')
  await save.click()
  await expect(edit).toBeFocused()
  await expect(current).toHaveText([
    `${entries[0].name} · 30 сек`,entries[1].name,`${entries[0].name} · 12 сек`,`${entries[0].name} · 20 сек`,
  ])
  expect(writes).toEqual([{
    operation_id:expect.any(String),expected_revision:1,items:[...items,{exercise_id:entries[0].id,planned_count:20}],
  }])
  await card.getByText('Состав на момент выполнения',{exact:true}).click()
  await expect(card.getByRole('list',{name:'Состав на момент выполнения'}).getByRole('listitem')).toHaveText([
    `${entries[0].name} · Плановое время: 30 сек`,`${entries[1].name} · Отметка`,`${entries[0].name} · Плановое время: 12 сек`,
  ])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await summary.click()
  await expect(card).toHaveJSProperty('open',false)
  await expect(summary).toHaveAccessibleName(`${name} 4 упражнения`)
  await expect(summary.getByText('4 упражнения',{exact:true})).toBeVisible()
})

test('appends a check-only position without a plan and stops at 100 items', async ({page},info) => {
  const {name,id,headers,entries,items}=await seedRoutineOrder(page,info.project.name,'Предел комплекса')
  const before=Array.from({length:99},()=>items[0])
  expect((await page.request.put(`/api/activity/routines/${id}/items`,{headers,data:{
    operation_id:crypto.randomUUID(),expected_revision:1,items:before,
  }})).ok()).toBe(true)
  await page.reload()
  const card=page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const edit=card.getByRole('button',{name:'Добавить упражнение',exact:true})
  const form=card.getByRole('form',{name:'Добавление упражнения'})
  const select=form.getByLabel('Упражнение из каталога')
  const save=form.getByRole('button',{name:'Сохранить добавление',exact:true})
  const writes:unknown[]=[]
  await page.route(`**/api/activity/routines/${id}/items`,async route=>{
    writes.push(route.request().postDataJSON())
    await route.continue()
  })
  await edit.click()
  await select.selectOption(entries[0].id)
  await form.getByLabel('План 100 (сек, необязательно)',{exact:true}).fill('30')
  await select.selectOption(entries[1].id)
  await expect(form.getByRole('textbox')).toHaveCount(0)
  await save.click()
  const current=card.getByRole('list',{name:'Текущий состав комплекса'}).getByRole('listitem')
  await expect(current).toHaveCount(100)
  await expect(current.last()).toHaveText(entries[1].name)
  expect(writes).toEqual([{
    operation_id:expect.any(String),expected_revision:2,items:[...before,items[1]],
  }])
  await edit.click()
  await expect(form.getByText('В комплексе уже 100 упражнений. Добавить ещё нельзя.')).toBeVisible()
  await expect(select).toHaveCount(0)
  await expect(save).toBeDisabled()
  await form.getByRole('button',{name:'Отменить добавление',exact:true}).click()
  expect(writes).toHaveLength(1)
})


test('removes just the selected position, preserves snapshots, and never empties the complex', async ({page},info) => {
  const {name,id,items,entries,headers}=await seedRoutineOrder(page,info.project.name,`Удаление позиции ${info.repeatEachIndex}`)
  const day='2007-04-08'
  const date=page.getByLabel('День по Москве:')
  await date.fill(day)
  expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day,
  }})).ok()).toBe(true)
  const card=page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  const title=card.getByText(name,{exact:true})
  const current=card.getByRole('list',{name:'Текущий состав комплекса'}).getByRole('listitem')
  const edit=card.getByRole('button',{name:'Убрать упражнение',exact:true})
  const form=card.getByRole('form',{name:'Удаление позиции из комплекса'})
  const select=form.getByLabel('Позиция для удаления')
  const save=form.getByRole('button',{name:'Сохранить удаление',exact:true})
  const cancel=form.getByRole('button',{name:'Отменить удаление',exact:true})
  const writes:unknown[]=[]
  await page.route(`**/api/activity/routines/${id}/items`,async route=>{
    writes.push(route.request().postDataJSON())
    if (writes.length!==1) return route.continue()
    expect((await route.fetch()).ok()).toBe(true)
    await route.abort('failed')
  })
  await title.click()
  await edit.click()
  await expect(form.getByRole('heading')).toBeFocused()
  await expect(save).toBeDisabled()
  await expect(form.getByRole('status')).toBeEmpty()
  await expect(select.getByRole('option')).toHaveText([
    'Выберите позицию',`1. ${entries[0].name} · 30 сек`,`2. ${entries[1].name}`,`3. ${entries[0].name} · 12 сек`,
  ])
  await select.selectOption('2')
  await expect(form.getByRole('status')).toHaveText('Позиция №3. Позиций после удаления: 2.')
  await expect(save).toHaveAccessibleDescription('Позиция №3. Позиций после удаления: 2.')
  await select.selectOption('0')
  await expect(form.getByRole('status')).toHaveText('Позиция №1. Позиций после удаления: 2.')
  await select.selectOption('')
  await expect(form.getByRole('status')).toBeEmpty()
  await expect(save).toBeDisabled()
  const readCompletion=async () => {
    const response=await page.request.get(`/api/activity/routines/${id}/completion?day=${day}`,{headers})
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const beforeCancel=await readCompletion()
  await select.selectOption('2')
  await expect(save).toHaveAccessibleDescription('Позиция №3. Позиций после удаления: 2.')
  await cancel.focus()
  await page.keyboard.press('Enter')
  await expect(form).toHaveCount(0)
  await expect(edit).toBeFocused()
  await expect(current).toHaveText([`${entries[0].name} · 30 сек`,entries[1].name,`${entries[0].name} · 12 сек`])
  expect(await readCompletion()).toEqual(beforeCancel)
  expect(writes).toEqual([])

  await edit.click()
  await expect(select).toHaveValue('')
  await select.selectOption('0')
  await save.click()
  await expect(form.getByRole('alert')).toContainText('Не удалось подтвердить')
  await expect(select).toBeDisabled()
  await expect(cancel).toBeDisabled()
  const retry=form.getByRole('button',{name:'Повторить сохранение удаления',exact:true})
  await expect(retry).toHaveAccessibleDescription('Позиция №1. Позиций после удаления: 2.')
  await retry.click()
  await expect(form).toHaveCount(0)
  await title.click()
  await expect(current).toHaveText([entries[1].name,`${entries[0].name} · 12 сек`])
  expect(writes).toEqual([{operation_id:expect.any(String),expected_revision:1,items:items.slice(1)},writes[0]])

  await edit.click()
  await select.selectOption('0')
  await expect(form.getByRole('status')).toHaveText('Позиция №1. Позиций после удаления: 1.')
  await save.click()
  await expect(edit).toBeFocused()
  await expect(current).toHaveText([`${entries[0].name} · 12 сек`])
  expect(writes[2]).toEqual({operation_id:expect.any(String),expected_revision:2,items:[items[2]]})
  await edit.click()
  await expect(form.getByText('В комплексе должно остаться хотя бы одно упражнение.')).toBeVisible()
  await expect(select).toHaveCount(0)
  await expect(form.getByRole('status')).toHaveCount(0)
  await expect(save).toBeDisabled()
  await cancel.click()
  expect(writes).toHaveLength(3)
  const summary=card.locator(':scope > summary')
  await summary.click()
  await expect(card).toHaveJSProperty('open',false)
  await expect(summary).toHaveAccessibleName(`${name} 1 упражнение`)
  await expect(summary.getByText('1 упражнение',{exact:true})).toBeVisible()
  await summary.click()
  await expect(date).toHaveValue(day)
  await card.getByText('Состав на момент выполнения',{exact:true}).click()
  await expect(card.getByRole('list',{name:'Состав на момент выполнения'}).getByRole('listitem')).toHaveText([
    `${entries[0].name} · Плановое время: 30 сек`,`${entries[1].name} · Отметка`,`${entries[0].name} · Плановое время: 12 сек`,
  ])
  const after=(await (await page.request.get('/api/activity/exercises',{headers})).json()) as {id:string}[]
  expect(after.map(row=>row.id)).toEqual(expect.arrayContaining(entries.map(entry=>entry.id)))
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

async function seedRoutineOrder(page: Page, device: string, label: string, withReps = false) {
  if (device === 'phone') await page.setViewportSize({width:320,height:720})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  await expect(page.getByLabel('День по Москве:')).toBeVisible()
  const headers = {Origin:'https://localhost:5173',
    'X-CSRF-Token':(await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const entries = []
  const variants = [['Планка','time'],['Растяжка','check']]
  if (withReps) variants.push(['Выпады','repetitions'])
  for (const [prefix, kind] of variants) {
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
  if (withReps) items.push({exercise_id:entries[2].id,planned_count:8})
  const response = await page.request.post('/api/activity/routines',{headers,data:{
    operation_id:crypto.randomUUID(),name,items,
  }})
  expect(response.ok()).toBe(true)
  await page.reload()
  return {name,entries,headers,items,id:(await response.json()).result_id as string}
}

test('marks only one routine and retries the original day after losing the response', async ({page}, testInfo) => {
  const {name, headers, items, id} = await seedRoutineOrder(page, testInfo.project.name, 'Быстрая отметка')
  const otherName = `Другой комплекс ${testInfo.project.name}`
  const otherResponse = await page.request.post('/api/activity/routines', {headers, data:{
    name:otherName, items, operation_id:crypto.randomUUID(),
  }})
  expect(otherResponse.ok()).toBe(true)
  const otherId = (await otherResponse.json()).result_id
  await page.reload()
  const date = page.getByLabel('День по Москве:')
  const firstDay = '2008-07-14'
  const nextDay = '2008-07-15'
  await date.fill(firstDay)
  const list = page.getByRole('list',{name:'Сохранённые комплексы'})
  const card = list.locator('details').filter({has:page.getByText(name,{exact:true})})
  const other = list.locator('details').filter({has:page.getByText(otherName,{exact:true})})
  const mark = card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})
  const markOther = other.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})
  await card.getByText(name,{exact:true}).click()
  await expect(mark).toBeEnabled()
  await other.getByText(otherName,{exact:true}).click()
  await expect(markOther).toBeEnabled()
  const attempts: unknown[] = []
  let firstReceiptId: string
  await page.route('**/api/activity/routine-completions', async route => {
    attempts.push(route.request().postDataJSON())
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    const receipt = await response.json()
    if (attempts.length === 1) {
      firstReceiptId = receipt.result_id
      await route.abort('failed')
    } else {
      expect(receipt).toMatchObject({result_id:firstReceiptId,replayed:true})
      await route.fulfill({response})
    }
  })
  await mark.click()
  await expect(card.getByRole('alert')).toContainText('Не удалось подтвердить')
  await date.fill(nextDay)
  await card.getByRole('button',{name:`Повторить отметку комплекса за ${firstDay}`,exact:true}).click()
  await expect(mark).toBeEnabled()
  await expect(markOther).toBeEnabled()
  await expect(date).toHaveValue(nextDay)
  expect(attempts).toEqual([
    {operation_id:expect.any(String),routine_id:id,day:firstDay}, attempts[0],
  ])
  const otherState = await page.request.get(`/api/activity/routines/${otherId}/completion?day=${firstDay}`)
  expect(await otherState.json()).toMatchObject({completion:null})
  const neighbor = await page.request.get(`/api/activity/routines/${id}/completion?day=${nextDay}`)
  expect(await neighbor.json()).toMatchObject({completion:null})
  const original = await page.request.get(`/api/activity/routines/${id}/completion?day=${firstDay}`)
  expect(await original.json()).toMatchObject({completion:{id:firstReceiptId!,minutes:null,habit_id:null}})
  await date.fill(firstDay)
  await expect(card.getByRole('status')).toHaveText('Комплекс выполнен')
  await expect(mark).toHaveCount(0)
  await expect(markOther).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('retries an unavailable routine day read without writing a mark', async ({page}, testInfo) => {
  const {name, id} = await seedRoutineOrder(page, testInfo.project.name, 'Повтор чтения отметки')
  const date = page.getByLabel('День по Москве:')
  await date.fill('2008-07-17')
  let reads = 0
  let writes = 0
  await page.route(`**/api/activity/routines/${id}/completion?day=*`, async route => {
    reads++
    if (reads === 1) await route.fulfill({status:503})
    else await route.continue()
  })
  await page.route('**/api/activity/routine-completions', async route => {
    writes++
    await route.continue()
  })
  const card = page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  await expect(card.getByRole('alert')).toContainText('Не удалось загрузить')
  const mark = card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})
  await expect(mark).toHaveCount(0)
  await card.getByRole('button',{name:'Повторить загрузку отметки комплекса',exact:true}).click()
  await expect(mark).toBeEnabled()
  expect(reads).toBe(2)
  expect(writes).toBe(0)
})

test('reads an existing mark when another client completes the same routine first', async ({page}, testInfo) => {
  const {name, id, headers} = await seedRoutineOrder(page, testInfo.project.name, 'Параллельная отметка')
  const day = '2008-07-18'
  await page.getByLabel('День по Москве:').fill(day)
  const card = page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const mark = card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})
  await expect(mark).toBeEnabled()
  const saved = await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day,minutes:12,
  }})
  expect(saved.ok()).toBe(true)
  const idFromOtherClient = (await saved.json()).result_id
  await mark.click()
  await expect(card.getByRole('status')).toHaveText('Комплекс выполнен')
  await expect(card.getByRole('alert')).toHaveCount(0)
  await expect(mark).toHaveCount(0)
  const current = await page.request.get(`/api/activity/routines/${id}/completion?day=${day}`)
  expect(await current.json()).toMatchObject({completion:{id:idFromOtherClient,minutes:12}})
})

test('confirms removal of one linked routine mark without changing the neighbor or same-name manual habit', async ({page}, testInfo) => {
  const {name,id,headers} = await seedRoutineOrder(page,testInfo.project.name,'Подтверждённое снятие')
  const date = page.getByLabel('День по Москве:')
  const today = (await (await page.request.get('/api/habits/marks')).json()).day as string
  const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0,10)
  const linkedName = `Связь комплекса ${testInfo.project.name}`
  const createHabit = async (label: string) => {
    const response = await page.request.post('/api/habits',{headers,data:{
      operation_id:crypto.randomUUID(),name:label,kind:'check',
    }})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const linked = await createHabit(linkedName)
  const manual = await createHabit(name)
  const manualMark = await page.request.post(`/api/habits/${manual}/marks`,{headers,data:{
    operation_id:crypto.randomUUID(),day:today,status:'not_done',expected_revision:0,
  }})
  expect(manualMark.ok()).toBe(true)
  const complete = async (day: string, habit_id?: string) => {
    const response = await page.request.post('/api/activity/routine-completions',{headers,data:{
      operation_id:crypto.randomUUID(),routine_id:id,day,habit_id,
    }})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const otherId = await complete(yesterday)
  const originalId = await complete(today,linked)
  await page.reload()
  const card = page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  const habits = page.getByRole('list',{name:'Список привычек на день'})
  const habitStatus = (label: string) => habits.getByRole('listitem')
    .filter({has:page.getByText(label,{exact:true})}).getByRole('status')
  await card.getByText(name,{exact:true}).click()
  const remove = card.getByRole('button',{name:'Снять отметку комплекса',exact:true})
  const confirm = card.getByRole('button',{name:'Подтвердить снятие',exact:true})
  const keep = card.getByRole('button',{name:'Оставить отметку',exact:true})
  await expect(habitStatus(linkedName)).toHaveText('Выполнено')
  await expect(habitStatus(name)).toHaveText('Не выполнено')
  const attempts: unknown[] = []
  await page.route('**/api/activity/routine-completions/cancel',async route => {
    attempts.push(route.request().postDataJSON())
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    if (attempts.length === 1) await route.abort('failed')
    else {
      expect(await response.json()).toMatchObject({result_id:originalId,replayed:true})
      await route.fulfill({response})
    }
  })
  await remove.click()
  await expect(keep).toBeFocused()
  await keep.click()
  await expect(remove).toBeFocused()
  expect(attempts).toEqual([])
  await remove.click()
  await date.fill(yesterday)
  await expect(confirm).toHaveCount(0)
  await expect(remove).toBeEnabled()
  await date.fill(today)
  await expect(remove).toBeEnabled()
  await remove.click()
  await confirm.click()
  await expect(card.getByRole('alert')).toContainText('Не удалось подтвердить снятие')
  await card.getByRole('button',{name:'Повторить снятие отметки комплекса',exact:true}).click()
  await expect(card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})).toBeEnabled()
  await expect(habitStatus(linkedName)).toHaveText('Нет записи')
  await expect(habitStatus(name)).toHaveText('Не выполнено')
  expect(attempts).toEqual([
    {operation_id:expect.any(String),completion_id:originalId,expected_revision:1}, attempts[0],
  ])
  const other = await page.request.get(`/api/activity/routines/${id}/completion?day=${yesterday}`)
  expect(await other.json()).toMatchObject({completion:{id:otherId}})
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('a stale removal confirmation does not cancel a replacement completion', async ({page}, testInfo) => {
  const {name,id,headers} = await seedRoutineOrder(page,testInfo.project.name,'Замена отметки')
  const day = '2008-07-26'
  const date = page.getByLabel('День по Москве:')
  await date.fill(day)
  const complete = async () => {
    const response = await page.request.post('/api/activity/routine-completions',{headers,data:{
      operation_id:crypto.randomUUID(),routine_id:id,day,minutes:12,
    }})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const original = await complete()
  const card = page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const remove = card.getByRole('button',{name:'Снять отметку комплекса',exact:true})
  await remove.click()
  const other = await page.request.post('/api/activity/routine-completions/cancel',{headers,data:{
    operation_id:crypto.randomUUID(),completion_id:original,expected_revision:1,
  }})
  expect(other.ok()).toBe(true)
  const replacement = await complete()
  await card.getByRole('button',{name:'Подтвердить снятие',exact:true}).click()
  await expect(card.getByRole('alert')).toContainText('Отметка уже изменилась')
  await expect(card.getByRole('status')).toHaveText('Комплекс выполнен')
  await expect(remove).toBeEnabled()
  const read = await page.request.get(`/api/activity/routines/${id}/completion?day=${day}`)
  expect(await read.json()).toMatchObject({completion:{id:replacement,minutes:12}})
})

test('adds, keeps or clears optional minutes in an existing routine without another completion', async ({page},testInfo) => {
  const {name,id} = await seedRoutineOrder(page,testInfo.project.name,'Правка длительности')
  const day = '2008-07-29'
  await page.getByLabel('День по Москве:').fill(day)
  const card = page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const mark = card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})
  const field = card.getByLabel('Минуты (необязательно)',{exact:true})
  await expect(field).toHaveCount(0)
  await mark.click()
  await expect(card.getByText('Длительность не указана',{exact:true})).toBeVisible()
  const dayPath = `/api/activity/routines/${id}/completion?day=${day}`
  const original = (await (await page.request.get(dayPath)).json()).completion
  const attempts: unknown[] = []
  await page.route('**/api/activity/routine-completions/*/minutes',async route=>{
    attempts.push(route.request().postDataJSON())
    await route.continue()
  })
  const add = card.getByRole('button',{name:'Добавить минуты',exact:true})
  const edit = card.getByRole('button',{name:'Изменить минуты',exact:true})
  const save = card.getByRole('button',{name:'Сохранить минуты',exact:true})
  const close = card.getByRole('button',{name:'Отменить правку минут',exact:true})
  await add.click()
  await expect(field).toBeFocused()
  await field.fill('0')
  await save.click()
  await expect(card.getByRole('alert')).toContainText('целое число')
  expect(attempts).toEqual([])
  await field.fill('12')
  await save.click()
  await expect(card.getByText('Длительность: 12 мин',{exact:true})).toBeVisible()
  await edit.click()
  await expect(field).toHaveValue('12')
  await field.fill('23')
  await close.click()
  await expect(edit).toBeFocused()
  await expect(card.getByText('Длительность: 12 мин',{exact:true})).toBeVisible()
  expect(attempts).toHaveLength(1)
  await card.getByText(name,{exact:true}).click()
  await expect(card).not.toHaveAttribute('open')
  const reread = page.waitForResponse(response => response.request().method()==='GET' && response.url().endsWith(dayPath))
  await card.getByText(name,{exact:true}).click()
  expect((await reread).ok()).toBe(true)
  await edit.click()
  await expect(field).toHaveValue('12')
  await field.fill('')
  await save.click()
  await expect(card.getByText('Длительность не указана',{exact:true})).toBeVisible()
  await expect(mark).toHaveCount(0)
  expect(attempts).toEqual([
    {operation_id:expect.any(String),expected_revision:1,minutes:12},
    {operation_id:expect.any(String),expected_revision:2,minutes:null},
  ])
  const after = (await (await page.request.get(dayPath)).json()).completion
  expect(after).toEqual({...original,revision:3})
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('names the routine and its Moscow day when editing minutes without touching an adjacent completion', async ({page},info) => {
  const {name,id,headers}=await seedRoutineOrder(page,info.project.name,`Длительность${'я'.repeat(65)}`)
  const date=page.getByLabel('День по Москве:')
  const days=['2008-07-26','2008-07-27'] as const
  const path=(day: string)=>`/api/activity/routines/${id}/completion?day=${day}`
  const original=await Promise.all(days.map(async (day,index)=>{
    const created=await page.request.post('/api/activity/routine-completions',{headers,data:{
      operation_id:crypto.randomUUID(),routine_id:id,day,minutes:index===0?12:19,
    }})
    expect(created.ok()).toBe(true)
    const result=await page.request.get(path(day))
    expect(result.ok()).toBe(true)
    return (await result.json()).completion
  }))
  const card=page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  const writes:string[]=[]
  page.on('request',req=>{
    if (req.url().includes('/api/activity/') && !['GET','HEAD'].includes(req.method())) writes.push(req.method())
  })
  await date.fill(days[0])
  await card.getByText(name,{exact:true}).click()
  const edit=card.getByRole('button',{name:'Изменить минуты',exact:true})
  const headingFor=(displayDay: string)=>`Минуты выполнения: ${name}, за ${displayDay} по Москве`
  await edit.click()
  const form=card.getByRole('form',{name:headingFor('26.07.2008'),exact:true})
  await expect(form.getByRole('heading',{name:headingFor('26.07.2008'),exact:true})).toBeVisible()
  await expect(form.locator('time')).toHaveAttribute('datetime',days[0])
  const field=form.getByLabel('Минуты (необязательно)',{exact:true})
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('12')
  await field.fill('37')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await form.getByRole('button',{name:'Отменить правку минут',exact:true}).click()
  await expect(form).toHaveCount(0)
  await expect(edit).toBeFocused()
  await expect(date).toHaveValue(days[0])
  await expect(card.getByText('Длительность: 12 мин',{exact:true})).toBeVisible()
  await date.fill(days[1])
  await edit.click()
  const adjacent=card.getByRole('form',{name:headingFor('27.07.2008'),exact:true})
  await expect(adjacent.locator('time')).toHaveAttribute('datetime',days[1])
  await expect(adjacent.getByLabel('Минуты (необязательно)',{exact:true})).toHaveValue('19')
  await expect(form).toHaveCount(0)
  expect(writes).toEqual([])
  for (const [index,day] of days.entries()) {
    const current=await page.request.get(path(day))
    expect(current.ok()).toBe(true)
    expect((await current.json()).completion).toEqual(original[index])
  }
})

test('replays lost minutes response on its original day and rereads a newer value', async ({page},testInfo) => {
  const {name,id,headers}=await seedRoutineOrder(page,testInfo.project.name,'Повтор длительности')
  const firstDay='2008-07-30'
  const otherDay='2008-07-31'
  const date=page.getByLabel('День по Москве:')
  await date.fill(firstDay)
  const saved=await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day:firstDay,
  }})
  expect(saved.ok()).toBe(true)
  const completionId=(await saved.json()).result_id
  const path=`/api/activity/routine-completions/${completionId}/minutes`
  const card=page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  const attempts: unknown[]=[]
  await page.route(`**${path}`,async route=>{
    attempts.push(route.request().postDataJSON())
    const response=await route.fetch()
    expect(response.ok()).toBe(true)
    if(attempts.length===1) await route.abort('failed')
    else {
      expect(await response.json()).toMatchObject({result_id:completionId,revision:2,replayed:true})
      await route.fulfill({response})
    }
  })
  await card.getByText(name,{exact:true}).click()
  await card.getByRole('button',{name:'Добавить минуты',exact:true}).click()
  await card.getByLabel('Минуты (необязательно)',{exact:true}).fill('12')
  await card.getByRole('button',{name:'Сохранить минуты',exact:true}).click()
  await expect(card.getByRole('alert')).toContainText('Не удалось подтвердить сохранение минут')
  const newer=await page.request.put(path,{headers,data:{
    operation_id:crypto.randomUUID(),expected_revision:2,minutes:21,
  }})
  expect(newer.ok()).toBe(true)
  await date.fill(otherDay)
  await card.getByRole('button',{name:`Повторить сохранение минут за ${firstDay}`,exact:true}).click()
  await expect(card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})).toBeEnabled()
  await expect(date).toHaveValue(otherDay)
  expect(attempts).toEqual([{operation_id:expect.any(String),expected_revision:1,minutes:12},attempts[0]])
  await date.fill(firstDay)
  await expect(card.getByText('Длительность: 21 мин',{exact:true})).toBeVisible()
  const current = await page.request.get(`/api/activity/routines/${id}/completion?day=${firstDay}`)
  expect(await current.json()).toMatchObject({completion:{id:completionId,revision:3,minutes:21}})
})

test('weekly activity counts a minutes correction once after its response is lost', async ({page},info) => {
  const {name,id,headers}=await seedRoutineOrder(page,info.project.name,'Подтверждённая сумма')
  const day=info.project.name==='phone'?'1994-09-04':'1995-09-04'
  const date=page.getByLabel('День по Москве:')
  await date.fill(day)
  const saved=await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day,minutes:11,
  }})
  expect(saved.ok()).toBe(true)
  const completionId=(await saved.json()).result_id
  const path=`/api/activity/routine-completions/${completionId}/minutes`
  const dayPath=`/api/activity/routines/${id}/completion?day=${day}`
  const summaryPath=`/api/activity/routine-completions/summary?days=7&end=${day}`

  const card=page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const activity=page.getByRole('region',{name:'Сводка активности',exact:true})
  const totals=activity.getByRole('group',{name:'Итоги комплексов',exact:true})
  await activity.getByRole('button',{name:'Сводка активности',exact:true}).click()
  await expect(totals.getByText('Записано: 11 мин (для 1 из 1 выполнений)',{exact:true})).toBeVisible()

  const writes:{method:string;path:string;data:unknown}[]=[]
  page.on('request',req=>{
    const {pathname}=new URL(req.url())
    if (pathname.startsWith('/api/activity/') && !['GET','HEAD'].includes(req.method())) {
      writes.push({method:req.method(),path:pathname,data:req.postDataJSON()})
    }
  })
  let attempts=0
  await page.route(`**${path}`,async route=>{
    const attempt=++attempts
    const response=await route.fetch()
    expect(response.ok()).toBe(true)
    expect(await response.json()).toMatchObject({result_id:completionId,revision:2,replayed:attempt!==1})
    if (attempt===1) await route.abort('failed')
    else await route.fulfill({response})
  })

  await card.getByRole('button',{name:'Изменить минуты',exact:true}).click()
  await card.getByLabel('Минуты (необязательно)',{exact:true}).fill('37')
  await card.getByRole('button',{name:'Сохранить минуты',exact:true}).click()
  await expect(card.getByRole('alert')).toContainText('Не удалось подтвердить сохранение минут')
  const beforeRetry=await page.request.get(dayPath)
  expect(beforeRetry.ok()).toBe(true)
  expect(await beforeRetry.json()).toMatchObject({completion:{id:completionId,revision:2,minutes:37}})
  expect(writes).toHaveLength(1)

  await card.getByRole('button',{name:'Повторить сохранение минут',exact:true}).click()
  await expect(card.getByText('Длительность: 37 мин',{exact:true})).toBeVisible()
  await expect(totals.getByText('Выполнено комплексов: 1',{exact:true})).toBeVisible()
  await expect(totals.getByText('Записано: 37 мин (для 1 из 1 выполнений)',{exact:true})).toBeVisible()
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([
    {path,method:'PUT',data:{operation_id:expect.any(String),expected_revision:1,minutes:37}},
    writes[0],
  ])
  const afterRetry=await page.request.get(dayPath)
  expect(afterRetry.ok()).toBe(true)
  expect(await afterRetry.json()).toMatchObject({completion:{id:completionId,revision:2,minutes:37}})
  const weekly=await page.request.get(summaryPath)
  expect(weekly.ok()).toBe(true)
  expect(await weekly.json()).toMatchObject({end:day,completions:1,completions_with_minutes:1,total_minutes:37})
})

test('shows independent activity totals for 7 and 30 days and counts only recorded minutes', async ({page},testInfo) => {
  const {name,id,headers}=await seedRoutineOrder(page,testInfo.project.name,'Итоги активности')
  if (testInfo.project.name==='phone') await page.setViewportSize({width:320,height:720})
  const desktop=testInfo.project.name==='desktop'
  const day=desktop?'2007-10-12':'2007-11-12'
  const earlier=desktop?'2007-10-06':'2007-11-06'
  const monthOnly=desktop?'2007-10-01':'2007-11-01'
  const later=desktop?'2007-10-20':'2007-11-20'
  const date=page.getByLabel('День по Москве:')
  await date.fill(day)
  expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day:earlier,
  }})).ok()).toBe(true)
  expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day:monthOnly,minutes:19,
  }})).ok()).toBe(true)
  const walk=page.getByRole('region',{name:'Прогулка',exact:true})
  await walk.getByRole('button',{name:'Отметить прогулку',exact:true}).click()
  await expect(walk.getByRole('status')).toHaveText('Прогулка отмечена')
  const summary=walk.getByRole('region',{name:'Сводка активности',exact:true})
  const routines=summary.getByRole('group',{name:'Итоги комплексов'})
  const walks=summary.getByRole('group',{name:'Итоги прогулок'})
  const reads:string[]=[]
  await page.route('**/api/activity/routine-completions/summary?*',async route=>{
    expect(route.request().method()).toBe('GET')
    reads.push(new URL(route.request().url()).searchParams.get('days') ?? '')
    if (reads.length===1) await route.fulfill({status:503})
    else await route.continue()
  })
  await expect(summary.getByRole('button',{name:'Сводка активности'})).toHaveAttribute('aria-expanded','false')
  expect(reads).toEqual([])
  await summary.getByRole('button',{name:'Сводка активности'}).click()
  await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 1')
  await expect(routines.getByRole('alert')).toHaveText('Не удалось загрузить сводку комплексов.')
  await expect(routines.getByText('Выполнено комплексов: 0')).toHaveCount(0)
  await routines.getByRole('button',{name:'Повторить загрузку сводки комплексов'}).click()
  await expect(routines.getByText('Выполнено комплексов: 1',{exact:true})).toBeVisible()
  await expect(routines.getByText('Длительность не указана',{exact:true})).toBeVisible()
  const card=page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  await card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true}).click()
  await expect(routines.getByText('Выполнено комплексов: 2',{exact:true})).toBeVisible()
  await card.getByRole('button',{name:'Добавить минуты',exact:true}).click()
  await card.getByLabel('Минуты (необязательно)').fill('12')
  await card.getByRole('button',{name:'Сохранить минуты',exact:true}).click()
  await expect(routines.getByText('Записано: 12 мин (для 1 из 2 выполнений)',{exact:true})).toBeVisible()
  await expect(card.getByText('Длительность: 12 мин',{exact:true})).toBeVisible()
  await card.getByText('История выполнений',{exact:true}).click()
  const recent = card.getByRole('list',{name:'Недавние выполнения',exact:true})
  const [recorded, unrecorded] = [day, earlier].map(value =>
    recent.locator('details').filter({has:page.locator(`time[datetime="${value}"]`)}))
  await expect(recorded.locator(':scope > summary')).toContainText('12 мин')
  await expect(unrecorded.locator(':scope > summary')).toContainText('Длительность не указана')
  for (const row of [recorded, unrecorded]) {
    await row.locator(':scope > summary').click()
    await expect(row.getByRole('list',{name:'Состав на момент выполнения',exact:true})
      .getByText('· Плановое время: 30 сек',{exact:true})).toBeVisible()
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await summary.getByRole('button',{name:'30 дней',exact:true}).click()
  await expect(routines.getByText('Выполнено комплексов: 3',{exact:true})).toBeVisible()
  await expect(routines.getByText('Записано: 31 мин (для 2 из 3 выполнений)',{exact:true})).toBeVisible()
  await expect(date).toHaveValue(day)
  await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 1')
  await card.getByRole('button',{name:'Снять отметку комплекса',exact:true}).click()
  await card.getByRole('button',{name:'Подтвердить снятие',exact:true}).click()
  await expect(routines.getByText('Выполнено комплексов: 2',{exact:true})).toBeVisible()
  await expect(routines.getByText('Записано: 19 мин (для 1 из 2 выполнений)',{exact:true})).toBeVisible()
  await summary.getByRole('button',{name:'7 дней',exact:true}).click()
  await expect(routines.getByText('Выполнено комплексов: 1',{exact:true})).toBeVisible()
  await expect(routines.getByText('Длительность не указана',{exact:true})).toBeVisible()
  await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 1')
  await date.fill(later)
  await expect(routines.getByText('Выполнено комплексов: 0',{exact:true})).toBeVisible()
  await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 0')
  await expect(routines.getByText(/Записано:|Длительность не указана/)).toHaveCount(0)
  expect(reads).toContain('30')
  expect(reads.at(-1)).toBe('7')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('shows the saved exercise order, labels and plans separately from the changed template', async ({page},info) => {
  const {name,id,items,entries,headers}=await seedRoutineOrder(page,info.project.name,'Исторический состав')
  const day=info.project.name==='phone'?'2007-04-03':'2007-03-03'
  const other=info.project.name==='phone'?'2007-04-04':'2007-03-04'
  const date=page.getByLabel('День по Москве:')
  await date.fill(day)
  expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day,
  }})).ok()).toBe(true)
  const renamed=`${entries[0].name} (новое имя)`
  expect((await page.request.put(`/api/activity/exercises/${entries[0].id}/name`,{headers,data:{
    operation_id:crypto.randomUUID(),expected_revision:1,name:renamed,
  }})).ok()).toBe(true)
  expect((await page.request.put(`/api/activity/routines/${id}/items`,{headers,data:{
    operation_id:crypto.randomUUID(),expected_revision:1,items:[items[2],items[1],items[0]],
  }})).ok()).toBe(true)

  await page.reload()
  await date.fill(day)
  await expect(date).toHaveValue(day)
  const card=page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const writes:string[]=[]
  page.on('request',request=>{
    if (new URL(request.url()).pathname.startsWith('/api/activity/')&&request.method()!=='GET') writes.push(request.method())
  })
  const trigger=card.getByText('Состав на момент выполнения',{exact:true})
  const frozen=card.getByRole('list',{name:'Состав на момент выполнения',exact:true})
  const current=card.getByRole('list',{name:'Текущий состав комплекса',exact:true})
  await expect(trigger).toBeVisible()
  await expect(frozen).toHaveCount(0)
  await trigger.click()
  await expect(frozen.getByRole('listitem')).toHaveText([
    `${entries[0].name} · Плановое время: 30 сек`,
    `${entries[1].name} · Отметка`,
    `${entries[0].name} · Плановое время: 12 сек`,
  ])
  await expect(current.getByRole('listitem')).toHaveText([
    `${renamed} · 12 сек`,entries[1].name,`${renamed} · 30 сек`,
  ])
  await expect(card.getByRole('button',{name:'Добавить минуты',exact:true})).toBeVisible()
  await date.fill(other)
  await expect(card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})).toBeVisible()
  await expect(trigger).toHaveCount(0)
  await date.fill(day)
  await trigger.click()
  await expect(frozen.getByRole('listitem')).toHaveCount(3)
  expect(writes).toEqual([])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('offers only eligible day habits, distinguishes equal names, and never saves the choice', async ({page},info) => {
  const {name,id,headers}=await seedRoutineOrder(page,info.project.name,'Выбор привычки')
  const today=(await (await page.request.get('/api/habits/marks')).json()).day as string
  async function add(name:string,description:string,kind='check') {
    const result=await page.request.post('/api/habits',{headers,data:{
      operation_id:crypto.randomUUID(),name,description,kind,...(kind==='quantity'?{unit:'раз'}:{}),
    }})
    expect(result.ok()).toBe(true)
    return (await result.json()).result_id as string
  }
  const same='Тест выбора '+info.project.name
  const first=await add(same,'Вариант А')
  const second=await add(same,'Вариант Б')
  const qty=await add(same+' количество','','quantity')
  const archived=await add(same+' архив','')
  const paused=await add(same+' пауза','')
  const occupied=await add(same+' занята','')
  expect((await page.request.post(`/api/habits/${occupied}/marks`,{headers,data:{
    operation_id:crypto.randomUUID(),day:today,status:'not_done',expected_revision:0,
  }})).ok()).toBe(true)
  let fail=false
  await page.route('**/api/habits/lifecycle?day=*',async route=>{
    if(fail)return route.fulfill({status:503})
    const response=await route.fetch()
    const result=await response.json()
    for(const entry of result.habits){
      if(entry.habit_id===archived)entry.status='archived'
      if(entry.habit_id===paused)entry.status='paused'
    }
    await route.fulfill({response,json:result})
  })
  const writes:unknown[]=[]
  page.on('request',req=>{
    if(new URL(req.url()).pathname.startsWith('/api/')&&req.method()!=='GET'
      && !req.url().includes('/auth/'))writes.push(req.postDataJSON())
  })
  await page.reload()
  const date=page.getByLabel('День по Москве:')
  await expect(date).toHaveValue(today)
  const card=page.getByRole('listitem').filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const trigger=card.getByText('Привычки для связи с комплексом',{exact:true})
  const picker=card.getByLabel('Доступная привычка')
  const quick=card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})
  await trigger.click()
  await expect(picker.locator(`option[value="${first}"]`)).toHaveText(/Вариант А/)
  await expect(picker.locator(`option[value="${second}"]`)).toHaveText(/Вариант Б/)
  for(const excluded of [qty,archived,paused,occupied]){
    await expect(picker.locator(`option[value="${excluded}"]`)).toHaveCount(0)
  }
  await expect(picker).toHaveValue('')
  await picker.selectOption(second)
  await expect(picker).toHaveValue(second)
  expect(writes).toEqual([])
  await date.fill('2006-01-02')
  await trigger.click()
  await expect(picker.locator(`option[value="${second}"]`)).toHaveCount(0)
  await expect(quick).toBeEnabled()
  fail=true
  await date.fill(today)
  await trigger.click()
  await expect(card.getByText('Не удалось загрузить доступные привычки.',{exact:false})).toBeVisible()
  await expect(quick).toBeEnabled()
  fail=false
  await page.getByRole('button',{name:'Обновить',exact:true}).click()
  await trigger.click()
  await expect(picker).toHaveValue('')
  await picker.selectOption(first)
  expect(writes).toEqual([])
  await quick.click()
  await expect(card.getByText('Комплекс выполнен',{exact:true})).toBeVisible()
  expect(writes).toEqual([expect.objectContaining({routine_id:id,day:today})])
  expect(writes[0]).not.toHaveProperty('habit_id')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('refreshes the failed habit catalog from the selected day without writing a mark', async ({page},info) => {
  const {name,items,headers}=await seedRoutineOrder(page,info.project.name,'Повтор каталога привычек')
  const today=(await (await page.request.get('/api/habits/marks')).json()).day as string
  async function add(label:string) {
    const response=await page.request.post('/api/habits',{headers,data:{
      operation_id:crypto.randomUUID(),name:label,kind:'check',
    }})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const eligible=await add('Можно выбрать '+info.project.name)
  const linked=await add('Уже связана '+info.project.name)
  const other=await page.request.post('/api/activity/routines',{headers,data:{
    operation_id:crypto.randomUUID(),name:'Другое выполнение '+info.project.name,items,
  }})
  expect(other.ok()).toBe(true)
  expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:(await other.json()).result_id,day:today,habit_id:linked,
  }})).ok()).toBe(true)
  let unavailable=true
  await page.route(url=>url.pathname==='/api/habits',route=>{
    if(unavailable&&route.request().method()==='GET')return route.fulfill({status:503})
    return route.continue()
  })
  const writes:string[]=[]
  page.on('request',req=>{
    if(/^\/api\/(activity|habits)(\/|$)/.test(new URL(req.url()).pathname)&&req.method()!=='GET')writes.push(req.method())
  })
  await page.reload()
  const card=page.getByRole('listitem').filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const trigger=card.getByText('Привычки для связи с комплексом',{exact:true})
  const quick=card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})
  await trigger.click()
  await expect(card.getByText(/Обновите день, чтобы повторить/)).toBeVisible()
  await expect(quick).toBeEnabled()
  unavailable=false
  const retry=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/habits'
    && response.request().method()==='GET' && response.ok())
  await page.getByRole('group',{name:'День привычек',exact:true}).getByRole('button',{name:'Обновить',exact:true}).click()
  await retry
  await trigger.click()
  const picker=card.getByLabel('Доступная привычка')
  await expect(picker.locator(`option[value="${eligible}"]`)).toHaveCount(1)
  await expect(picker.locator(`option[value="${linked}"]`)).toHaveCount(0)
  await expect(picker).toHaveValue('')
  await expect(quick).toBeEnabled()
  await expect(page.getByLabel('День по Москве:')).toHaveValue(today)
  expect(writes).toEqual([])
})

test('blocks a stale habit choice when refreshing an open routine picker fails', async ({page},info) => {
  const {name,id,headers}=await seedRoutineOrder(page,info.project.name,'Обновление открытого выбора')
  const todayResponse=await page.request.get('/api/habits/marks')
  expect(todayResponse.ok()).toBe(true)
  const {day}=await todayResponse.json()
  async function add(name:string) {
    const response=await page.request.post('/api/habits',{headers,data:{
      operation_id:crypto.randomUUID(),name,kind:'check',
    }})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const firstName='Привычка для связи '+crypto.randomUUID().slice(0,8)
  const secondName='Соседняя привычка '+crypto.randomUUID().slice(0,8)
  const first=await add(firstName)
  const second=await add(secondName)
  const readCompletion=async()=>{
    const response=await page.request.get(`/api/activity/routines/${id}/completion?day=${day}`)
    expect(response.ok()).toBe(true)
    return (await response.json()).completion
  }
  const readMarks=async()=>{
    const response=await page.request.get(`/api/habits/marks?day=${day}`)
    expect(response.ok()).toBe(true)
    const {marks}=await response.json()
    return marks.filter((mark:{habit_id:string})=>[first,second].includes(mark.habit_id))
  }
  const isCatalog=(url:string,method:string)=>new URL(url).pathname==='/api/habits'&&method==='GET'
  let failNext=false
  let failures=0
  await page.route(url=>url.pathname==='/api/habits',route=>{
    if(!failNext||!isCatalog(route.request().url(),route.request().method()))return route.continue()
    failNext=false
    failures++
    return route.fulfill({status:503})
  })

  await page.reload()
  const date=page.getByLabel('День по Москве:',{exact:true})
  await expect(date).toHaveValue(day)
  const card=page.getByRole('list',{name:'Сохранённые комплексы'}).getByRole('listitem')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const trigger=card.getByText('Привычки для связи с комплексом',{exact:true})
  const picker=card.getByLabel('Доступная привычка')
  const link=card.getByRole('button',{name:'Отметить комплекс и привычку',exact:true})
  const quick=card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})
  await trigger.click()
  await picker.selectOption(first)
  await expect(link).toBeEnabled()
  const writes:{path:string; method:string; body:unknown}[]=[]
  page.on('request',req=>{
    const {pathname}=new URL(req.url())
    if(/^\/api\/(activity|habits)(\/|$)/.test(pathname)&&!['GET','HEAD','OPTIONS'].includes(req.method())) {
      writes.push({path:pathname,method:req.method(),body:req.postDataJSON()})
    }
  })
  const renamed=firstName+' новое имя'
  await page.getByRole('button',{name:`Изменить карточку: ${firstName}`,exact:true}).click()
  const editor=page.getByRole('form',{name:'Редактирование карточки привычки'})
  await editor.getByLabel('Название привычки',{exact:true}).fill(renamed)
  failNext=true
  await editor.getByRole('button',{name:'Сохранить карточку',exact:true}).click()
  const error=card.getByText(/Не удалось загрузить доступные привычки\./)
  await expect(error).toBeVisible()
  expect(failures).toBe(1)
  await expect(picker).toHaveCount(0)
  await expect(link).toHaveCount(0)
  await expect(quick).toBeEnabled()
  await expect(date).toHaveValue(day)
  const edit=expect.objectContaining({path:`/api/habits/${first}/metadata`,method:'PUT',body:expect.objectContaining({name:renamed})})
  expect(writes).toEqual([edit])
  expect(await readCompletion()).toBeNull()
  expect(await readMarks()).toEqual([])

  const retry=page.waitForResponse(res=>isCatalog(res.url(),res.request().method())&&res.ok())
  await page.getByRole('group',{name:'День привычек',exact:true})
    .getByRole('button',{name:'Обновить',exact:true}).click()
  await retry
  // The day refresh may remount the disclosure; open it only if closed.
  if(!(await trigger.evaluate(el=>(el.parentElement as HTMLDetailsElement).open))) await trigger.click()
  await expect(error).toHaveCount(0)
  await expect(picker.locator(`option[value="${first}"]`)).toHaveText(renamed)
  await expect(picker.locator(`option[value="${second}"]`)).toHaveText(secondName)
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([edit])
  expect(await readCompletion()).toBeNull()
  expect(await readMarks()).toEqual([])
  expect(failures).toBe(1)

  await picker.selectOption(first)
  await quick.click()
  await expect(card.getByText('Комплекс выполнен',{exact:true})).toBeVisible()
  expect(writes).toEqual([edit,{
    path:'/api/activity/routine-completions',method:'POST',
    body:{operation_id:expect.any(String),routine_id:id,day},
  }])
  expect(await readCompletion()).toMatchObject({habit_id:null,revision:1})
  expect(await readMarks()).toEqual([])
})

test('links only the confirmed habit, replays a lost response and removes only its own mark', async ({page},info) => {
  const {name,id,headers}=await seedRoutineOrder(page,info.project.name,'Явное сохранение связи')
  const today=(await (await page.request.get('/api/habits/marks')).json()).day as string
  const yesterday=new Date(Date.parse(today)-86_400_000).toISOString().slice(0,10)
  const habitName='Одинаковое название '+info.project.name
  async function add(description:string) {
    const response=await page.request.post('/api/habits',{headers,data:{
      operation_id:crypto.randomUUID(),name:habitName,description,kind:'check',
    }})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const manual=await add('Ручная')
  const linked=await add('Для комплекса')
  const attempts:unknown[]=[]
  await page.route('**/api/activity/routine-completions',async route=>{
    if(route.request().method()!=='POST')return route.continue()
    attempts.push(route.request().postDataJSON())
    const response=await route.fetch()
    if(attempts.length===1) {
      expect(response.status()).toBe(409)
      return route.fulfill({response})
    }
    expect(response.ok()).toBe(true)
    if(attempts.length===2)return route.abort('failed')
    expect(await response.json()).toMatchObject({replayed:true})
    return route.fulfill({response})
  })
  await page.reload()
  const date=page.getByLabel('День по Москве:')
  await expect(date).toHaveValue(today)
  const card=page.getByRole('listitem').filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const trigger=card.getByText('Привычки для связи с комплексом',{exact:true})
  const picker=card.getByLabel('Доступная привычка')
  const save=card.getByRole('button',{name:'Отметить комплекс и привычку',exact:true})
  const routineRead=async (day=today)=>(await page.request.get(`/api/activity/routines/${id}/completion?day=${day}`)).json()
  const ownMarks=async (day=today)=>{
    const data=await (await page.request.get(`/api/habits/marks?day=${day}`)).json()
    return data.marks.filter((mark:{habit_id:string})=>[manual,linked].includes(mark.habit_id))
      .map((mark:{habit_id:string;status:string})=>[mark.habit_id,mark.status]).sort()
  }
  await trigger.click()
  await expect(save).toBeDisabled()
  await picker.selectOption(manual)
  expect(attempts).toEqual([])
  expect((await page.request.post(`/api/habits/${manual}/marks`,{headers,data:{
    operation_id:crypto.randomUUID(),day:today,status:'not_done',expected_revision:0,
  }})).ok()).toBe(true)
  await save.click()
  await expect(card.getByRole('alert')).toHaveText('У этой привычки уже есть отметка. Она не изменена.')
  expect((await routineRead()).completion).toBeNull()
  expect(await ownMarks()).toEqual([[manual,'not_done']])
  await trigger.click()
  await expect(picker.locator(`option[value="${manual}"]`)).toHaveCount(0)
  await picker.selectOption(linked)
  expect(attempts).toHaveLength(1)
  await save.click()
  await expect(card.getByRole('alert')).toContainText('Не удалось подтвердить отметку')
  await date.fill(yesterday)
  const retry=card.getByRole('button',{name:`Повторить отметку комплекса и привычки за ${today}`,exact:true})
  await retry.click()
  await expect(card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})).toBeEnabled()
  await expect(date).toHaveValue(yesterday)
  expect(await ownMarks(yesterday)).toEqual([])
  expect((await routineRead(yesterday)).completion).toBeNull()
  expect(attempts).toEqual([
    {operation_id:expect.any(String),routine_id:id,day:today,habit_id:manual},
    {operation_id:expect.any(String),routine_id:id,day:today,habit_id:linked},
    attempts[1],
  ])
  expect((await routineRead()).completion).toMatchObject({habit_id:linked,revision:1})
  expect(await ownMarks()).toEqual([[manual,'not_done'],[linked,'done']].sort())
  await date.fill(today)
  const habits=page.getByRole('list',{name:'Список привычек на день'})
  const habit=(description:string)=>habits.getByRole('listitem')
    .filter({has:page.getByText(habitName,{exact:true})})
    .filter({has:page.getByText(description,{exact:true})})
  const linkedCard=habit('Для комплекса')
  const manualCard=habit('Ручная')
  const controls=(habitCard:typeof linkedCard)=>habitCard.getByRole('group',{name:`Отметка: ${habitName}`})
  const explanation='Отмечено выполнением комплекса. Измените отметку в разделе «Комплексы упражнений».'
  await expect(linkedCard.getByRole('status')).toHaveText('Выполнено')
  await expect(linkedCard.getByText(explanation,{exact:true})).toBeVisible()
  await expect(controls(linkedCard)).toHaveCount(0)
  await expect(linkedCard.getByRole('button',{name:`Изменить карточку: ${habitName}`})).toBeEnabled()
  await expect(manualCard.getByText(explanation,{exact:true})).toHaveCount(0)
  await expect(controls(manualCard).getByRole('button',{name:'Снять отметку',exact:true})).toBeEnabled()
  const linkedText = card.getByText(/^Связанная привычка:/)
  await expect(linkedText).toContainText('Для комплекса')
  await expect(linkedText).not.toContainText('Ручная')
  const remove=card.getByRole('button',{name:'Снять отметку комплекса',exact:true})
  await remove.click()
  const confirm=card.getByRole('group',{name:'Подтверждение снятия отметки комплекса'})
  await expect(confirm.getByText(/^Также будет снята отметка привычки/)).toContainText('Для комплекса')
  await expect(confirm).not.toContainText('Ручная')
  await card.getByRole('button',{name:'Подтвердить снятие',exact:true}).click()
  await expect(linkedCard.getByRole('status')).toHaveText('Нет записи')
  await expect(linkedCard.getByText(explanation,{exact:true})).toHaveCount(0)
  await expect(manualCard.getByRole('status')).toHaveText('Не выполнено')
  expect(await ownMarks()).toEqual([[manual,'not_done']])
  const restored=controls(linkedCard).getByRole('button',{name:'Выполнено',exact:true})
  await expect(restored).toBeEnabled()
  await restored.click()
  await expect(linkedCard.getByRole('status')).toHaveText('Выполнено')
  await expect(linkedCard.getByText(explanation,{exact:true})).toHaveCount(0)
  await expect(controls(linkedCard).getByRole('button',{name:'Снять отметку',exact:true})).toBeEnabled()
  expect(await ownMarks()).toEqual([[manual,'not_done'],[linked,'done']].sort())
  expect((await routineRead()).completion).toBeNull()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('distinguishes an unnamed link, an older response, and an unlinked completion', async ({page},info) => {
  const {name,id,headers}=await seedRoutineOrder(page,info.project.name,'Название связи')
  const today=(await (await page.request.get('/api/habits/marks')).json()).day as string
  const yesterday=new Date(Date.parse(today)-86_400_000).toISOString().slice(0,10)
  const habitName='Тестовая привычка для просмотра '+info.project.name
  const habit=await page.request.post('/api/habits',{headers,data:{
    operation_id:crypto.randomUUID(),name:habitName,description:'',kind:'check',
  }})
  expect(habit.ok()).toBe(true)
  const habitId=(await habit.json()).result_id as string
  for (const [day,linked] of [[today,true],[yesterday,false]] as const) {
    expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
      operation_id:crypto.randomUUID(),routine_id:id,day,...(linked ? {habit_id:habitId} : {}),
    }})).ok()).toBe(true)
  }
  let failCatalog=true
  let legacy=false
  await page.route(/\/api\/habits$/,route=>
    failCatalog && route.request().method()==='GET' ? route.fulfill({status:503}) : route.continue())
  await page.route(`**/api/activity/routines/${id}/completion?day=*`,async route=>{
    if (!legacy) return route.continue()
    const response=await route.fetch()
    const data=await response.json()
    if (data.completion) delete data.completion.habit_id
    await route.fulfill({response,json:data})
  })
  await page.reload()
  const date=page.getByLabel('День по Москве:')
  await expect(date).toHaveValue(today)
  const card=page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const label=card.getByText(/^Связанная привычка:/)
  const unknown=card.getByText('Не удалось проверить связь с привычкой.',{exact:true})
  const remove=card.getByRole('button',{name:'Снять отметку комплекса',exact:true})
  const confirm=card.getByRole('group',{name:'Подтверждение снятия отметки комплекса'})
  const keep=confirm.getByRole('button',{name:'Оставить отметку',exact:true})
  await expect(label).toHaveText('Связанная привычка: название недоступно')
  await remove.click()
  await expect(confirm).toContainText('Связанная отметка привычки тоже будет снята; название недоступно.')
  await keep.click()
  failCatalog=false
  await page.getByRole('button',{name:'Повторить загрузку',exact:true}).click()
  await expect(label).toHaveText('Связанная привычка: '+habitName)
  await date.fill(yesterday)
  await expect(card.getByText('Комплекс выполнен',{exact:true})).toBeVisible()
  await expect(label).toHaveCount(0)
  await expect(unknown).toHaveCount(0)
  await remove.click()
  await expect(confirm).not.toContainText('привычк')
  await keep.click()
  legacy=true
  await date.fill(today)
  await expect(unknown).toBeVisible()
  await expect(label).toHaveCount(0)
  await remove.click()
  await expect(confirm).toContainText('Не удалось проверить, затронет ли снятие привычку.')
  await keep.click()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('renames a routine on a narrow phone and reconciles a lost response without reverting a newer name', async ({page}, info) => {
  const {name,id,items,headers}=await seedRoutineOrder(page,info.project.name,'Правка имени')
  const path = `/api/activity/routines/${id}/name`
  const date = page.getByLabel('День по Москве:')
  await date.fill('2008-07-14')
  const completionPath = `/api/activity/routines/${id}/completion`
  const marked = await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day:'2008-07-14',
  }})
  expect(marked.ok()).toBe(true)
  await page.getByText(name,{exact:true}).click()
  const edit = page.getByRole('button',{name:'Переименовать комплекс',exact:true})
  const form = page.getByRole('form',{name:'Переименование комплекса'})
  const field = form.getByLabel('Новое название комплекса')
  const save = form.getByRole('button',{name:'Сохранить название комплекса',exact:true})
  const attempts: unknown[] = []
  await page.route(`**${path}`,async route => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length!==1) return route.continue()
    expect((await route.fetch()).ok()).toBe(true)
    await route.abort('failed')
  })
  await edit.click()
  await expect(field).toBeFocused()
  await field.fill('Несохранённое название')
  await form.getByRole('button',{name:'Отменить переименование'}).click()
  await expect(edit).toBeFocused()
  expect(attempts).toEqual([])
  await edit.click()
  await expect(field).toHaveValue(name)
  await field.fill('  ')
  await save.click()
  await expect(form.getByRole('alert')).toContainText('от 1 до 120')
  const firstName = 'Я'.repeat(120)
  await field.fill(`  ${firstName}  `)
  await save.click()
  await expect(field).toBeDisabled()
  await expect(form.getByRole('alert')).toContainText('Не удалось подтвердить')
  const newest = `Имя из другого окна ${info.project.name} ${'Ж'.repeat(80)}`
  const newer = await page.request.put(path,{headers,data:{
    operation_id:crypto.randomUUID(),expected_revision:2,name:newest,
  }})
  expect(newer.ok()).toBe(true)
  await form.getByRole('button',{name:'Повторить переименование'}).click()
  await expect(form).toHaveCount(0)
  await expect(edit).toBeFocused()
  await expect(page.getByText(newest,{exact:true})).toBeVisible()
  expect(attempts).toEqual([expect.objectContaining({expected_revision:1,name:firstName}),attempts[0]])
  await expect(date).toHaveValue('2008-07-14')
  const stored = await (await page.request.get(completionPath,{params:{day:'2008-07-14'}})).json()
  expect(stored.completion.snapshot.name).toBe(name)
  const rows = await (await page.request.get('/api/activity/routines')).json()
  expect(rows.find((row:{id:string})=>row.id===id)).toMatchObject({name:newest,items,revision:3})
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.reload()
  await expect(page.getByText(newest,{exact:true})).toBeVisible()
})

test('keeps the name draft on a revision conflict and requires a fresh explicit save', async ({page}, info) => {
  const {name,id,items,headers}=await seedRoutineOrder(page,info.project.name,'Конфликт имени')
  const endpoint = `/api/activity/routines/${id}`
  const date = page.getByLabel('День по Москве:')
  await date.fill('2008-07-15')
  await page.getByText(name,{exact:true}).click()
  await page.getByRole('button',{name:'Переименовать комплекс',exact:true}).click()
  const form = page.getByRole('form',{name:'Переименование комплекса'})
  const field = form.getByLabel('Новое название комплекса')
  const save = form.getByRole('button',{name:'Сохранить название комплекса',exact:true})
  const draft = `Мой черновик ${info.project.name}`
  const current = `Актуальный вариант ${info.project.name}`
  await field.fill(draft)
  expect((await page.request.put(`${endpoint}/name`,{headers,data:{
    operation_id:crypto.randomUUID(),expected_revision:1,name:current,
  }})).ok()).toBe(true)
  const newItems = items.slice().reverse()
  expect((await page.request.put(`${endpoint}/items`,{headers,data:{
    operation_id:crypto.randomUUID(),expected_revision:2,items:newItems,
  }})).ok()).toBe(true)
  await save.click()
  await expect(form.getByRole('alert')).toContainText('Черновик сохранён.')
  await expect(field).toHaveValue(draft)
  await expect(save).toBeDisabled()
  await form.getByRole('button',{name:'Обновить данные комплекса'}).click()
  await expect(form.getByRole('status')).toContainText(current)
  await expect(field).toHaveValue(draft)
  await expect(field).toBeFocused()
  const read = async () => (await (await page.request.get('/api/activity/routines')).json())
    .find((row:{id:string})=>row.id===id)
  expect(await read()).toMatchObject({name:current,items:newItems,revision:3})
  await save.click()
  await expect(page.getByText('Название комплекса сохранено.',{exact:true})).toBeVisible()
  expect(await read()).toMatchObject({name:draft,items:newItems,revision:4})
  await expect(date).toHaveValue('2008-07-15')
})

test('searches saved routines without hiding an edit or a saved mark awaiting retry', async ({page},info) => {
  const {name,id,items,headers}=await seedRoutineOrder(page,info.project.name,'Подъём для поиска')
  const otherName=`Вечерняя разминка ${info.project.name}`
  const second=await page.request.post('/api/activity/routines',{headers,data:{
    operation_id:crypto.randomUUID(),name:otherName,items,
  }})
  expect(second.ok()).toBe(true)
  await page.reload()
  const date=page.getByLabel('День по Москве:')
  const firstDay='2008-07-14'
  const secondDay='2008-07-15'
  await date.fill(firstDay)
  const region=page.getByRole('region',{name:'Комплексы упражнений'})
  const search=region.getByRole('searchbox',{name:'Поиск комплексов по названию'})
  const list=region.getByRole('list',{name:'Сохранённые комплексы',exact:true})
  const card=list.getByRole('listitem').filter({has:page.getByText(name,{exact:true})})
  const needle='  ПОДЪЕ\u0308М ДЛЯ ПОИСКА  '
  await search.fill(needle)
  await expect(page.getByText(name,{exact:true})).toBeVisible()
  await expect(page.getByText(otherName,{exact:true})).toBeHidden()

  await card.getByText(name,{exact:true}).click()
  const edit=card.getByRole('button',{name:'Переименовать комплекс',exact:true})
  await edit.click()
  const form=card.getByRole('form',{name:'Переименование комплекса'})
  const input=form.getByLabel('Новое название комплекса')
  await input.fill('Не терять черновик')
  await search.fill(otherName.toUpperCase())
  await expect(input).toHaveValue('Не терять черновик')
  await expect(page.getByText(otherName,{exact:true})).toBeVisible()
  await expect(region.getByText(/незавершённой правкой/)).toBeVisible()
  await region.getByRole('button',{name:'Очистить поиск комплексов'}).click()
  await expect(search).toBeFocused()
  await expect(input).toHaveValue('Не терять черновик')
  await expect(date).toHaveValue(firstDay)
  await form.getByRole('button',{name:'Отменить переименование'}).click()

  const attempts: unknown[]=[]
  await page.route('**/api/activity/routine-completions',async route=>{
    attempts.push(route.request().postDataJSON())
    if (attempts.length!==1) return route.continue()
    expect((await route.fetch()).ok()).toBe(true)
    await route.abort('failed')
  })
  await card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true}).click()
  await expect(card.getByRole('alert')).toContainText('Не удалось подтвердить отметку')
  await search.fill('неттакогокомплекса')
  await expect(region.getByText('Комплексы не найдены.',{exact:true})).toBeVisible()
  await date.fill(secondDay)
  await expect(search).toHaveValue('неттакогокомплекса')
  const retry=card.getByRole('button',{name:`Повторить отметку комплекса за ${firstDay}`,exact:true})
  await expect(retry).toBeVisible()
  await retry.focus()
  await page.keyboard.press('Enter')
  await expect(list).toBeHidden()
  await expect(search).toBeFocused()
  expect(attempts).toEqual([expect.objectContaining({routine_id:id,day:firstDay}),attempts[0]])
  await expect(date).toHaveValue(secondDay)
  await search.fill(needle)
  await expect(card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})).toBeVisible()
  await date.fill(firstDay)
  await expect(card.getByText('Комплекс выполнен',{exact:true})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('returns keyboard focus before hiding a filtered routine after cancelling a draft', async ({page},info) => {
  const {name,id}=await seedRoutineOrder(page,info.project.name,'Фокус после фильтра')
  const day='2008-07-14'
  const date=page.getByLabel('День по Москве:')
  await date.fill(day)
  const region=page.getByRole('region',{name:'Комплексы упражнений'})
  const search=region.getByRole('searchbox',{name:'Поиск комплексов по названию'})
  const card=region.locator('li').filter({has:page.getByText(name,{exact:true})})
  const heading=card.getByText(name,{exact:true})
  const add=card.getByRole('button',{name:'Добавить минуты',exact:true})
  const cancel=card.getByRole('button',{name:'Отменить правку минут',exact:true})
  const remove=card.getByRole('button',{name:'Снять отметку комплекса',exact:true})
  await heading.click()
  await card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true}).click()
  await expect(add).toBeVisible()
  const path=`/api/activity/routines/${id}/completion?day=${day}`
  const before=await (await page.request.get(path)).json()

  await add.click()
  await card.getByLabel('Минуты (необязательно)').fill('10')
  await cancel.focus()
  await page.keyboard.press('Enter')
  await expect(add).toBeFocused()

  await add.click()
  await card.getByLabel('Минуты (необязательно)').fill('11')
  await search.fill('неттакогокомплекса')
  await expect(cancel).toBeVisible()
  await cancel.focus()
  await page.keyboard.press('Enter')
  await expect(card).toBeHidden()
  await expect(search).toBeFocused()

  await search.fill(name)
  await remove.click()
  const keep=card.getByRole('button',{name:'Оставить отметку',exact:true})
  await search.fill('неттакогокомплекса')
  await expect(keep).toBeVisible()
  await keep.focus()
  await page.keyboard.press('Enter')
  await expect(card).toBeHidden()
  await expect(search).toBeFocused()

  await expect(date).toHaveValue(day)
  expect(await (await page.request.get(path)).json()).toEqual(before)
})

test('shares the activity range and ignores late replies for the previous range', async ({page},info) => {
  const {id,headers}=await seedRoutineOrder(page,info.project.name,'Единый период активности')
  const desktop=info.project.name==='desktop'
  if (!desktop) await page.setViewportSize({width:320,height:720})
  const [day,extra,weekStart,monthStart,endLabel]=desktop
    ? ['2009-03-31','2009-03-10','25.03.2009','02.03.2009','31.03.2009']
    : ['2009-05-31','2009-05-10','25.05.2009','02.05.2009','31.05.2009']
  const date=page.getByLabel('День по Москве:')
  await date.fill(day)
  expect((await page.request.put('/api/activity/walk',{headers,data:{
    operation_id:crypto.randomUUID(),day:extra,walked:true,expected_revision:0,
  }})).ok()).toBe(true)
  expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day:extra,minutes:19,
  }})).ok()).toBe(true)

  let release!: () => void
  const gate=new Promise<void>(resolve => { release=resolve })
  const held=new Set<string>()
  let released=0
  await page.route(/\/api\/activity\/(walk|routine-completions)\/summary\?/,async route=>{
    const url=new URL(route.request().url())
    expect(route.request().method()).toBe('GET')
    expect(url.searchParams.get('end')).toBe(day)
    if (url.searchParams.get('days')!=='7' || held.has(url.pathname)) return route.continue()
    held.add(url.pathname)
    const result=await route.fetch()
    await gate
    try { await route.fulfill({response:result}) } catch { /* The stale request may already be aborted. */ }
    finally { released++ }
  })

  const summary=page.getByRole('region',{name:'Сводка активности',exact:true})
  const choices=summary.getByRole('group',{name:'Период активности',exact:true})
  const week=choices.getByRole('button',{name:'7 дней',exact:true})
  const month=choices.getByRole('button',{name:'30 дней',exact:true})
  const walks=summary.getByRole('group',{name:'Итоги прогулок',exact:true})
  const routines=summary.getByRole('group',{name:'Итоги комплексов',exact:true})
  await summary.getByRole('button',{name:'Сводка активности',exact:true}).click()
  try {
    await expect(week).toHaveAttribute('aria-pressed','true')
    await expect.poll(()=>held.size).toBe(2)
    await expect(summary.locator('time')).toHaveText([weekStart,endLabel])
    await month.click()
    await expect(month).toHaveAttribute('aria-pressed','true')
    await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 1')
    await expect(routines.getByText('Записано: 19 мин (для 1 из 1 выполнений)',{exact:true})).toBeVisible()
    await expect(summary.locator('time')).toHaveText([monthStart,endLabel])
  } finally { release() }
  await expect.poll(()=>released).toBe(2)
  await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 1')
  await expect(routines.getByText('Выполнено комплексов: 1',{exact:true})).toBeVisible()
  await week.click()
  await expect(summary.locator('time')).toHaveText([weekStart,endLabel])
  await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 0')
  await expect(routines.getByText('Выполнено комплексов: 0',{exact:true})).toBeVisible()
  await expect(date).toHaveValue(day)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('ignores a late routine summary after changing the Moscow day while walks fail', async ({page},info) => {
  const {id,headers}=await seedRoutineOrder(page,info.project.name,'Дни сводки активности')
  const [first,second]=info.project.name==='desktop'
    ? ['1996-02-29','1996-04-30']
    : ['1992-02-29','1992-04-30']
  const date=page.getByLabel('День по Москве:')
  await date.fill(first)
  for (const [day,minutes] of [[first,19],[second,42]] as const) {
    expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
      operation_id:crypto.randomUUID(),routine_id:id,day,minutes,
    }})).ok()).toBe(true)
  }
  expect((await page.request.put('/api/activity/walk',{headers,data:{
    operation_id:crypto.randomUUID(),day:first,walked:true,expected_revision:0,
  }})).ok()).toBe(true)

  const summary=page.getByRole('region',{name:'Сводка активности',exact:true})
  const walks=summary.getByRole('group',{name:'Итоги прогулок',exact:true})
  const routines=summary.getByRole('group',{name:'Итоги комплексов',exact:true})
  const toggle=summary.getByRole('button',{name:'Сводка активности',exact:true})
  const month=summary.getByRole('button',{name:'30 дней',exact:true})
  const heading=routines.getByRole('heading')
  const total=(minutes:number)=>routines.getByText(`Записано: ${minutes} мин (для 1 из 1 выполнений)`,{exact:true})
  const routineReads:string[]=[]
  const walkReads:string[]=[]
  const writes:string[]=[]
  page.on('request',req=>{
    const {pathname}=new URL(req.url())
    if (pathname.startsWith('/api/') && !['GET','HEAD'].includes(req.method())) writes.push(pathname)
  })
  let walkAvailable=false
  let delayed: {day:string; gate:Promise<void>; fetched:boolean; finished:boolean} | undefined
  await page.route(/\/api\/activity\/(walk|routine-completions)\/summary\?/,async route=>{
    const url=new URL(route.request().url())
    const end=url.searchParams.get('end') ?? ''
    const days=url.searchParams.get('days')
    expect(route.request().method()).toBe('GET')
    if (url.pathname.endsWith('/walk/summary')) {
      walkReads.push(`${end}/${days}`)
      return walkAvailable ? route.continue() : route.fulfill({status:503})
    }

    routineReads.push(`${end}/${days}`)
    const pending=delayed
    if (!pending || end!==pending.day || days!=='30' || pending.fetched) return route.continue()
    const result=await route.fetch()
    expect(result.ok()).toBe(true)
    pending.fetched=true
    await pending.gate
    try { await route.fulfill({response:result}) } catch { /* The old request may already be aborted. */ }
    finally { pending.finished=true }
  })

  async function checkLate(from:string,to:string,oldMinutes:number,newMinutes:number,start:string,end:string,begin:()=>Promise<void>) {
    let release!: () => void
    const held={day:from,gate:new Promise<void>(resolve=>{release=resolve}),fetched:false,finished:false}
    delayed=held
    try {
      await begin()
      await expect.poll(()=>held.fetched).toBe(true)
      await expect(routines.getByRole('status')).toHaveText('Загружаем сводку комплексов…')
      await expect(heading).toHaveCount(0)
      await date.fill(to)
      await expect(total(newMinutes)).toBeVisible()
      await expect(walks.getByRole('alert')).toHaveText('Не удалось загрузить сводку прогулок.')
    } finally { release() }
    await expect.poll(()=>held.finished).toBe(true)
    delayed=undefined
    await expect(total(newMinutes)).toBeVisible()
    await expect(total(oldMinutes)).toHaveCount(0)
    await expect(heading).toHaveText('Итоги комплексов за 30 дней')
    await expect(date).toHaveValue(to)
    await expect(summary.locator('time')).toHaveText([start,end])
    await expect(month).toHaveAttribute('aria-pressed','true')
    await expect(walks.getByRole('alert')).toHaveText('Не удалось загрузить сводку прогулок.')
  }

  await toggle.click()
  await expect(total(19)).toBeVisible()
  await expect(heading).toHaveText('Итоги комплексов за 7 дней')
  await checkLate(first,second,19,42,`01.04.${second.slice(0,4)}`,`30.04.${second.slice(0,4)}`,()=>month.click())
  await date.fill(first)
  await expect(total(19)).toBeVisible()
  const febStart=info.project.name==='desktop' ? '31.01.1996' : '31.01.1992'
  await checkLate(second,first,42,19,febStart,`29.02.${first.slice(0,4)}`,()=>date.fill(second))

  expect(routineReads).toEqual([`${first}/7`,`${first}/30`,`${second}/30`,`${first}/30`,`${second}/30`,`${first}/30`])
  expect(walkReads).toEqual(routineReads)
  walkAvailable=true
  await walks.getByRole('button',{name:'Повторить загрузку сводки прогулок'}).click()
  await expect(walks.getByRole('status')).toHaveText('Дней с прогулкой: 1')
  await expect(total(19)).toBeVisible()
  expect(walkReads.slice(routineReads.length)).toEqual([`${first}/30`])
  await expect(heading).toHaveText('Итоги комплексов за 30 дней')
  expect(routineReads).toHaveLength(6)
  expect(writes).toEqual([])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('jumps from yesterday to routines without changing the day or its marks', async ({page},info) => {
  const {name,id,headers}=await seedRoutineOrder(page,info.project.name,'Быстрый переход')
  if (info.project.name==='phone') await page.setViewportSize({width:320,height:680})
  const date=page.getByLabel('День по Москве:')
  const today=await date.inputValue()
  const day=page.getByRole('group',{name:'День привычек',exact:true})
  await day.getByRole('button',{name:'Вчера',exact:true}).click()
  await expect(date).not.toHaveValue(today)
  const selected=await date.inputValue()
  const saved=await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day:selected,minutes:17,
  }})
  expect(saved.ok()).toBe(true)

  const writes:string[]=[]
  page.on('request',req=>{
    if (new URL(req.url()).pathname.startsWith('/api/') && !['GET','HEAD'].includes(req.method())) writes.push(req.method())
  })
  const jump=page.getByRole('button',{name:'К комплексам',exact:true})
  if (info.project.name==='phone') {
    expect((await jump.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await jump.tap()
  } else {
    await jump.press('Enter')
  }
  const heading=page.getByRole('heading',{name:'Комплексы упражнений',exact:true})
  await expect(heading).toBeFocused()
  await expect(heading).toBeInViewport()
  await expect(date).toHaveValue(selected)
  await expect(page.getByRole('button',{name:'Сводка активности',exact:true})).toHaveAttribute('aria-expanded','false')
  if (info.project.name==='desktop') {
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button',{name:'Создать комплекс',exact:true})).toBeFocused()
  }
  const row=page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await expect(row).not.toHaveAttribute('open','')
  await row.getByText(name,{exact:true}).click()
  await expect(row.getByText('Длительность: 17 мин',{exact:true})).toBeVisible()
  expect(writes).toEqual([])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('opens recent completions and their saved snapshots without changing the selected day', async ({page},info) => {
  const first=await seedRoutineOrder(page,info.project.name,'История одного комплекса')
  const {headers}=first
  const created=await page.request.post('/api/activity/routines',{headers,data:{
    operation_id:crypto.randomUUID(),name:`Другой комплекс • история ${info.project.name}`,items:first.items,
  }})
  expect(created.ok()).toBe(true)
  const secondId=(await created.json()).result_id
  const [day,prior,dayLabel,priorLabel]=info.project.name==='phone'
    ? ['2013-05-04','2013-05-03','04.05.2013','03.05.2013']
    : ['2013-04-04','2013-04-03','04.04.2013','03.04.2013']
  const date=page.getByLabel('День по Москве:')
  for (const [routineId,selected,minutes] of [[first.id,day,null],[first.id,prior,7],[secondId,prior,22]] as const) {
    expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
      operation_id:crypto.randomUUID(),routine_id:routineId,day:selected,minutes,
    }})).ok()).toBe(true)
  }
  const renamed=`Новое упражнение • ${info.project.name}`
  expect((await page.request.put(`/api/activity/exercises/${first.entries[0].id}/name`,{headers,data:{
    operation_id:crypto.randomUUID(),expected_revision:1,name:renamed,
  }})).ok()).toBe(true)
  await page.reload()
  await date.fill(day)
  const writes:string[]=[]
  let historyReads=0
  await page.route(/\/api\/activity\/routines\/[^/]+\/completions\?/,async route=>{
    const url=new URL(route.request().url())
    expect(url.pathname).toBe(`/api/activity/routines/${first.id}/completions`)
    expect([url.searchParams.get('end'),url.searchParams.get('days')]).toEqual([day,'7'])
    if (++historyReads===1) await route.fulfill({status:503})
    else await route.continue()
  })
  const snapshotReads:string[]=[]
  await page.route(url=>url.pathname===`/api/activity/routines/${first.id}/completion` && url.searchParams.get('day')===prior,
    async route=>{
      const request=route.request()
      expect(request.method()).toBe('GET')
      snapshotReads.push(request.url())
      if (snapshotReads.length===1) await route.fulfill({status:503})
      else await route.continue()
    })
  page.on('request',req=>{
    if (new URL(req.url()).pathname.startsWith('/api/activity/') && req.method()!=='GET') writes.push(req.method())
  })

  const summary=page.getByRole('region',{name:'Сводка активности',exact:true})
  await summary.getByRole('button',{name:'Сводка активности',exact:true}).click()
  const totals=summary.getByRole('group',{name:'Итоги комплексов',exact:true})
  await expect(totals.getByText('Выполнено комплексов: 3',{exact:true})).toBeVisible()
  const row=page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(first.name,{exact:true})})
  await row.getByText(first.name,{exact:true}).click()
  await expect(row.getByText('Комплекс выполнен',{exact:true})).toBeVisible()
  expect(historyReads).toBe(0)
  const historyToggle=row.getByText('История выполнений',{exact:true})
  await historyToggle.press('Enter')
  const history=row.getByRole('group',{name:'История выполнений',exact:true})
  await expect(history.getByRole('alert')).toHaveText('Не удалось загрузить историю выполнений.')
  await history.getByRole('button',{name:'Повторить загрузку истории'}).click()
  await expect(historyToggle).toBeFocused()
  const recent=history.getByRole('list',{name:'Недавние выполнения',exact:true})
  await expect(recent.locator('time')).toHaveText([dayLabel,priorLabel])
  await expect(recent.getByText('Длительность не указана',{exact:false})).toBeVisible()
  await expect(recent.getByText('22 мин',{exact:false})).toHaveCount(0)
  const current=row.getByRole('list',{name:'Текущий состав комплекса',exact:true}).getByRole('listitem')
  const currentPlan=[`${renamed} · 30 сек`,first.entries[1].name,`${renamed} · 12 сек`]
  await expect(current).toHaveText(currentPlan)
  expect(snapshotReads).toEqual([])
  const priorEntry=recent.locator('details').filter({has:page.getByText(priorLabel,{exact:true})})
  const priorToggle=priorEntry.locator('summary')
  const snapshot=priorEntry.getByRole('list',{name:'Состав на момент выполнения',exact:true})
  await priorToggle.press('Enter')
  await expect(priorEntry.getByRole('alert')).toHaveText('Не удалось загрузить сохранённый состав.')
  await expect(snapshot).toHaveCount(0)
  await expect(current).toHaveText(currentPlan)
  await expect(date).toHaveValue(day)
  expect(snapshotReads).toHaveLength(1)
  expect(writes).toEqual([])

  await priorEntry.getByRole('button',{name:'Повторить загрузку состава',exact:true}).press('Enter')
  await expect(priorToggle).toBeFocused()
  await expect(snapshot.getByRole('listitem')).toHaveText([
    `${first.entries[0].name} · Плановое время: 30 сек`,
    `${first.entries[1].name} · Отметка`,
    `${first.entries[0].name} · Плановое время: 12 сек`,
  ])
  await expect(priorEntry.getByRole('alert')).toHaveCount(0)
  await expect(current).toHaveText(currentPlan)
  expect(snapshotReads).toEqual([snapshotReads[0],snapshotReads[0]])
  await expect(date).toHaveValue(day)
  await expect(totals.getByText('Выполнено комплексов: 3',{exact:true})).toBeVisible()
  expect(writes).toEqual([])

  await row.getByRole('button',{name:'Снять отметку комплекса',exact:true}).click()
  await row.getByRole('button',{name:'Подтвердить снятие',exact:true}).click()
  await expect(recent.locator('time')).toHaveText([priorLabel])
  await expect(totals.getByText('Выполнено комплексов: 2',{exact:true})).toBeVisible()
  await expect(date).toHaveValue(day)
  expect(writes).toEqual(['POST'])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('copies an ordered routine into a new draft and discards an edited copy then retries saving without duplicating it or changing the original', async ({page}, testInfo) => {
  const {name, entries, headers, items, id} = await seedRoutineOrder(page, testInfo.project.name, 'Копирование', true)
  await page.setViewportSize({width:320,height:740})
  const secondName = `Другой ${crypto.randomUUID().slice(0,8)} ${'Д'.repeat(90)}`
  const second = await page.request.post('/api/activity/routines',{headers,data:{
    operation_id:crypto.randomUUID(),name:secondName,items:[items[1]],
  }})
  expect(second.ok()).toBe(true)
  await page.reload()
  const day = '2008-07-14'
  const saved = await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day,minutes:19,
  }})
  expect(saved.ok()).toBe(true)
  const date = page.getByLabel('День по Москве:')
  await date.fill(day)
  const region = page.getByRole('region',{name:'Комплексы упражнений'})
  const card = region.getByRole('list',{name:'Сохранённые комплексы'}).getByRole('listitem')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const copy = card.getByRole('button',{name:'Скопировать состав в новый комплекс',exact:true})
  const form = region.getByRole('form',{name:'Новый комплекс'})
  const start = region.getByRole('button',{name:'Создать комплекс'})
  const title = form.getByLabel('Название комплекса')
  const source = form.getByText('Состав скопирован из:',{exact:false})
  const secondCard = region.getByRole('list',{name:'Сохранённые комплексы'}).getByRole('listitem')
    .filter({has:page.getByText(secondName,{exact:true})})
  await secondCard.getByText(secondName,{exact:true}).click()
  const secondCopy = secondCard.getByRole('button',{name:'Скопировать состав в новый комплекс',exact:true})
  const cancel = form.getByRole('button',{name:'Отменить создание комплекса'})
  const attempts: unknown[] = []
  const receipts: { result_id: string; replayed: boolean }[] = []
  await page.route('**/api/activity/routines', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    attempts.push(route.request().postDataJSON())
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    receipts.push(await response.json())
    if (attempts.length === 1) return route.abort('failed')
    return route.fulfill({response})
  })
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/activity/') && request.method() !== 'GET') writes.push(`${request.method()} ${path}`)
  })
  const read = async () => {
    const response = await page.request.get('/api/activity/routines')
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const completion = async (routineId: string) =>
    (await page.request.get(`/api/activity/routines/${routineId}/completion?day=${day}`)).json()
  const before = await completion(id)
  expect(before).toMatchObject({completion:{minutes:19}})
  const catalogueBefore = await read()
  const current = card.getByRole('list',{name:'Текущий состав комплекса',exact:true}).getByRole('listitem')
  const snapshot = card.getByRole('list',{name:'Состав на момент выполнения',exact:true}).getByRole('listitem')
  await card.getByText('Состав на момент выполнения',{exact:true}).click()
  const originalPlan = [
    `${entries[0].name} · 30 сек`, entries[1].name, `${entries[0].name} · 12 сек`, `${entries[2].name} · 8 повт.`,
  ]
  const frozenPlan = [
    `${entries[0].name} · Плановое время: 30 сек`, `${entries[1].name} · Отметка`,
    `${entries[0].name} · Плановое время: 12 сек`, `${entries[2].name} · Повторения · План: 8 повт.`,
  ]
  await expect(current).toHaveText(originalPlan)
  await expect(snapshot).toHaveText(frozenPlan)

  await start.click()
  await expect(source).toHaveCount(0)
  await title.fill('Не заменять этот черновик')
  await expect(copy).toBeDisabled()
  await expect(title).toHaveValue('Не заменять этот черновик')
  await cancel.click()
  if (testInfo.project.name === 'phone') await copy.tap()
  else await copy.press('Enter')
  await expect(title).toBeFocused()
  await expect(source).toHaveText(`Состав скопирован из: ${name}`)
  await expect(title).toHaveAccessibleDescription(`Состав скопирован из: ${name}`)
  await expect(title).toHaveValue('')
  await expect(form.getByRole('list',{name:'Состав нового комплекса'}).locator('strong'))
    .toHaveText([entries[0].name,entries[1].name,entries[0].name,entries[2].name])
  await expect(form.getByLabel('План 1 (секунды, необязательно)')).toHaveValue('30')
  await expect(form.getByLabel('План 2 (', {exact:false})).toHaveCount(0)
  await expect(form.getByLabel('План 3 (секунды, необязательно)')).toHaveValue('12')
  await expect(form.getByLabel('План 4 (повторения, необязательно)')).toHaveValue('8')
  await expect(date).toHaveValue(day)
  const discarded = `Отменённая копия ${testInfo.project.name}`
  await title.fill(discarded)
  const plan1 = form.getByLabel('План 1 (секунды, необязательно)')
  const plan3 = form.getByLabel('План 3 (секунды, необязательно)')
  await plan1.fill('47')
  await plan3.fill('24')
  await expect(plan1).toHaveValue('47')
  await expect(plan3).toHaveValue('24')
  if (testInfo.project.name === 'phone') await cancel.tap()
  else await cancel.press('Enter')
  await expect(form).toHaveCount(0)
  await expect(region.getByText(discarded,{exact:true})).toHaveCount(0)
  await expect(current).toHaveText(originalPlan)
  await expect(snapshot).toHaveText(frozenPlan)
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([])
  expect(attempts).toEqual([])
  expect(await read()).toEqual(catalogueBefore)
  expect(await completion(id)).toEqual(before)

  await start.click()
  await expect(source).toHaveCount(0)
  await expect(title).toHaveValue('')
  await cancel.click()
  await secondCopy.click()
  await expect(source).toHaveText(`Состав скопирован из: ${secondName}`)
  await expect(title).toHaveValue('')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await cancel.click()
  await copy.click()
  await expect(source).toHaveText(`Состав скопирован из: ${name}`)
  await expect(title).toHaveValue('')
  await expect(plan1).toHaveValue('30')
  await expect(plan3).toHaveValue('12')
  const newName = `Новый вариант комплекса ${testInfo.project.name}`
  await title.fill(newName)
  await form.getByLabel('План 3 (секунды, необязательно)').fill('14')
  await form.getByRole('button',{name:'Сохранить комплекс',exact:true}).click()
  await expect(form.getByRole('alert')).toContainText('Не удалось подтвердить')
  await expect(title).toHaveValue(newName)
  await expect(title).toBeDisabled()
  await expect(form.getByLabel('План 3 (секунды, необязательно)')).toHaveValue('14')
  const expectedItems = items.map((item,index) => index === 2 ? {...item,planned_count:14} : item)
  expect(attempts).toEqual([{operation_id:expect.any(String),name:newName,items:expectedItems}])
  expect(receipts[0]).toMatchObject({result_id:expect.any(String),replayed:false})
  const copyId = receipts[0].result_id
  expect(copyId).not.toBe(id)
  const savedWhileUnconfirmed = (await read()).filter((row:{name:string}) => row.name === newName)
  expect(savedWhileUnconfirmed).toEqual([expect.objectContaining({id:copyId,items:expectedItems})])
  const retry = form.getByRole('button',{name:'Повторить сохранение комплекса',exact:true})
  if (testInfo.project.name === 'phone') await retry.tap()
  else await retry.press('Enter')
  await expect(region.getByText('Комплекс сохранён.',{exact:true})).toBeVisible()
  await expect(region.getByText(newName,{exact:true})).toHaveCount(1)
  expect(attempts).toEqual([attempts[0],attempts[0]])
  expect(receipts[1]).toMatchObject({result_id:copyId,replayed:true})
  expect(writes).toEqual(['POST /api/activity/routines','POST /api/activity/routines'])
  const rows = await read()
  expect(rows.filter((row:{name:string}) => row.name === newName)).toEqual(savedWhileUnconfirmed)
  expect(rows.find((row:{id:string}) => row.id === id)).toEqual(expect.objectContaining({name,items}))
  expect(await completion(copyId)).toMatchObject({completion:null})
  expect(await completion(id)).toEqual(before)
  await start.click()
  await expect(source).toHaveCount(0)
  await expect(title).toHaveValue('')
  await expect(date).toHaveValue(day)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('shows only the saved historical name in day and history snapshots', async ({page},info) => {
  const {name,id,headers}=await seedRoutineOrder(page,info.project.name,'Историческое имя')
  const before = '2014-06-08'
  const later = '2014-06-09'
  const missing = '2014-06-07'
  const currentName = `Новое название комплекса ${info.project.name}`
  const mark = async (day:string) => expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day,
  }})).ok()).toBe(true)
  await mark(before)
  await mark(missing)
  const date = page.getByLabel('День по Москве:')
  await date.fill(before)
  const row = page.getByRole('list',{name:'Сохранённые комплексы'}).getByRole('listitem')
    .filter({has:page.getByText(name,{exact:true})})
  await row.getByText(name,{exact:true}).click()
  const daySnapshot = page.getByText('Состав на момент выполнения',{exact:true})
  const historical = page.getByText('Название на момент выполнения:',{exact:false})
  await daySnapshot.click()
  await expect(page.getByRole('list',{name:'Состав на момент выполнения'})).toBeVisible()
  await expect(historical).toHaveCount(0)

  await row.getByRole('button',{name:'Переименовать комплекс',exact:true}).click()
  const form = page.getByRole('form',{name:'Переименование комплекса'})
  await form.getByLabel('Новое название комплекса').fill(currentName)
  await form.getByRole('button',{name:'Сохранить название комплекса',exact:true}).click()
  await expect(historical).toHaveText(`Название на момент выполнения: ${name}`)
  await mark(later)
  await page.route(url=>url.pathname.endsWith(`/routines/${id}/completion`) && url.searchParams.get('day')===missing,
    async route=>{
      const response=await route.fetch()
      const data=await response.json()
      delete data.completion.snapshot.name
      await route.fulfill({response,json:data})
    })
  await date.fill(later)
  await daySnapshot.click()
  await expect(page.getByRole('list',{name:'Состав на момент выполнения'})).toBeVisible()
  await expect(historical).toHaveCount(0)
  await page.getByText('История выполнений',{exact:true}).click()
  const history=page.getByRole('group',{name:'История выполнений',exact:true})
  await history.getByText('08.06.2014',{exact:true}).click()
  await expect(history.getByText('Название на момент выполнения:',{exact:false})).toHaveText(
    `Название на момент выполнения: ${name}`)
  await history.getByText('07.06.2014',{exact:true}).click()
  await expect(history.getByRole('list',{name:'Состав на момент выполнения'})).toHaveCount(2)
  await expect(history.getByText('Название на момент выполнения:',{exact:false})).toHaveCount(1)
  await expect(date).toHaveValue(later)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('jumps to a completed day across a month boundary only after a pending mark is confirmed', async ({page},info) => {
  const {name,id,headers}=await seedRoutineOrder(page,info.project.name,'Переход из истории')
  const [first,prior,label] = ['2016-03-01','2016-02-29','29.02.2016']
  const marked = await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day:prior,minutes:17,
  }})
  expect(marked.ok()).toBe(true)
  const priorId = (await marked.json()).result_id
  const date = page.getByLabel('День по Москве:')
  await date.fill(first)
  const row=page.getByRole('list',{name:'Сохранённые комплексы'}).getByRole('listitem')
    .filter({has:page.getByText(name,{exact:true})})
  const heading=row.locator('summary').filter({has:page.getByText(name,{exact:true})})
  await heading.click()
  await row.getByText('История выполнений',{exact:true}).click()
  const history=row.getByRole('group',{name:'История выполнений',exact:true})
  const jump=history.getByRole('button',{name:`Открыть день ${label}`,exact:true})
  await history.getByRole('list',{name:'Недавние выполнения'}).getByText(label,{exact:true}).click()
  await expect(history.getByRole('list',{name:'Состав на момент выполнения'})).toBeVisible()
  await expect(date).toHaveValue(first)
  const attempts: unknown[] = []
  await page.route('**/api/activity/routine-completions',async route=>{
    attempts.push(route.request().postDataJSON())
    if (attempts.length!==1) return route.continue()
    expect((await route.fetch()).ok()).toBe(true)
    return route.abort('failed')
  })
  await row.getByRole('button',{name:'Отметить выполнение комплекса',exact:true}).click()
  await expect(row.getByRole('alert')).toContainText('Не удалось подтвердить')
  await expect(jump).toBeDisabled()
  await expect(date).toHaveValue(first)
  await row.getByRole('button',{name:'Повторить отметку комплекса',exact:true}).click()
  await expect(jump).toBeEnabled()
  if (info.project.name === 'phone') await jump.tap()
  else await jump.press('Enter')
  await expect(date).toHaveValue(prior)
  await expect(heading).toBeFocused()
  await expect(row.getByText('Длительность: 17 мин',{exact:true})).toBeVisible()
  await expect(jump).toHaveCount(0)
  expect(attempts).toEqual([{operation_id:expect.any(String),routine_id:id,day:first},attempts[0]])
  const snapshot = await (await page.request.get(`/api/activity/routines/${id}/completion?day=${prior}`)).json()
  expect(snapshot.completion).toMatchObject({id:priorId,minutes:17})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('opens the exercise catalog without changing the selected day or routine draft', async ({page},info) => {
  const {entries}=await seedRoutineOrder(page,info.project.name,'Переход к каталогу')
  const date=page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  await date.fill('2005-05-04')
  const routines=page.getByRole('region',{name:'Комплексы упражнений'})
  await routines.getByRole('button',{name:'Создать комплекс',exact:true}).click()
  const draft=routines.getByRole('form',{name:'Новый комплекс'})
  const name=draft.getByLabel('Название комплекса')
  const select=draft.getByLabel('Упражнение из каталога')
  await name.fill('Черновик для каталога')
  await select.selectOption(entries[0].id)
  await draft.getByRole('button',{name:'Добавить в комплекс',exact:true}).click()
  const plan=draft.getByLabel(/План 1/)
  await plan.fill('37')
  await select.selectOption(entries[1].id)

  const writes:string[]=[]
  page.on('request',req=>{
    if (new URL(req.url()).pathname.startsWith('/api/') && !['GET','HEAD'].includes(req.method())) writes.push(req.method())
  })
  const jump=routines.getByRole('button',{name:'К каталогу упражнений',exact:true})
  const heading=page.getByRole('heading',{name:'Каталог упражнений',exact:true})
  await jump.scrollIntoViewIfNeeded()
  if (info.project.name==='phone')   await expect(heading).not.toBeInViewport()
  if (info.project.name==='phone') {
    expect((await jump.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await jump.tap()
  } else {
    await jump.press('Enter')
  }
  await expect(heading).toBeFocused()
  await expect(heading).toBeInViewport()
  if (info.project.name==='desktop') {
    await page.keyboard.press('Tab')
    await expect(page.getByRole('searchbox',{name:'Поиск упражнений по названию'})).toBeFocused()
  }
  await expect(date).toHaveValue('2005-05-04')
  await expect(draft).toBeVisible()
  await expect(name).toHaveValue('Черновик для каталога')
  await expect(plan).toHaveValue('37')
  await expect(select).toHaveValue(entries[1].id)
  await expect(draft.getByRole('listitem')).toContainText(entries[0].name)
  expect(writes).toEqual([])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('counts matching routines separately from an unmatched draft left visible', async ({page},info) => {
  const {name,headers,items}=await seedRoutineOrder(page,info.project.name,'Правка вне поиска')
  const prefix=`${info.project.name} Северная орбита`
  for (const suffix of ['утро','вечер']) {
    const saved=await page.request.post('/api/activity/routines',{headers,data:{
      operation_id:crypto.randomUUID(),name:`${prefix} ${suffix}`,items,
    }})
    expect(saved.ok()).toBe(true)
  }
  await page.reload()
  const date=page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  await date.fill('1974-04-15')
  const region=page.getByRole('region',{name:'Комплексы упражнений'})
  const search=region.getByRole('searchbox',{name:'Поиск комплексов по названию'})
  const list=region.getByRole('list',{name:'Сохранённые комплексы',exact:true})
  const visibleRows=list.locator(':scope > li:not([hidden])')
  const card=list.getByRole('listitem').filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  await card.getByRole('button',{name:'Переименовать комплекс',exact:true}).click()
  const draft=card.getByLabel('Новое название комплекса')
  await draft.fill('Название пока не сохранено')
  const total=await visibleRows.count()
  expect(total).toBeGreaterThanOrEqual(3)
  const writes:string[]=[]
  page.on('request',req=>{
    if (new URL(req.url()).pathname.startsWith('/api/') && !['GET','HEAD'].includes(req.method())) writes.push(req.method())
  })
  const count=region.getByText(/^Совпадений:/)
  await search.fill(`  ${prefix.toUpperCase()}  `)
  await expect(count).toHaveText(`Совпадений: 2 из ${total.toLocaleString('ru-RU')}.`)
  await expect(visibleRows).toHaveCount(3)
  await expect(draft).toHaveValue('Название пока не сохранено')
  await search.fill('никогда нет совпадений')
  await expect(count).toHaveText(`Совпадений: 0 из ${total.toLocaleString('ru-RU')}.`)
  await expect(region.getByText('Комплексы не найдены.',{exact:true})).toBeVisible()
  await expect(visibleRows).toHaveCount(1)
  await search.fill('  ')
  await expect(count).toHaveCount(0)
  await expect(visibleRows).toHaveCount(total)
  await search.fill(prefix)
  await region.getByRole('button',{name:'Очистить поиск комплексов'}).press('Enter')
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('')
  await expect(count).toHaveCount(0)
  await expect(visibleRows).toHaveCount(total)
  await expect(draft).toHaveValue('Название пока не сохранено')
  await expect(date).toHaveValue('1974-04-15')
  expect(writes).toEqual([])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('updates active routine search only after a confirmed rename and restores search focus', async ({page},info) => {
  if (info.project.name==='phone') await page.setViewportSize({width:320,height:720})
  const {name,id,items}=await seedRoutineOrder(page,info.project.name,'Янтарный горизонт')
  const newName=`Лазурный горизонт ${info.project.name}`
  const day='1972-06-13'
  const date=page.getByLabel('День по Москве:')
  await date.fill(day)
  const region=page.getByRole('region',{name:'Комплексы упражнений'})
  const search=region.getByRole('searchbox',{name:'Поиск комплексов по названию'})
  const list=region.getByRole('list',{name:'Сохранённые комплексы',exact:true})
  const count=region.getByText(/^Совпадений:/)
  await expect(list.getByText(name,{exact:true})).toBeVisible()
  const total=(await list.locator(':scope > li:not([hidden])').count()).toLocaleString('ru-RU')
  await search.fill(name)
  await expect(count).toHaveText(`Совпадений: 1 из ${total}.`)
  const title=list.getByText(name,{exact:true})
  await title.click()
  await list.getByRole('button',{name:'Переименовать комплекс',exact:true}).press('Enter')
  const form=list.getByRole('form',{name:'Переименование комплекса'})
  await form.getByLabel('Новое название комплекса').fill(newName)

  const path=`/api/activity/routines/${id}/name`
  const writes:string[]=[]
  page.on('request',req=>{
    const currentPath=new URL(req.url()).pathname
    if (currentPath.startsWith('/api/activity/') && !['GET','HEAD'].includes(req.method())) {
      writes.push(`${req.method()} ${currentPath}`)
    }
  })
  let release=()=>{}
  const gate=new Promise<void>(resolve=>{release=resolve})
  let saved=false
  await page.route(`**${path}`,async route=>{
    const response=await route.fetch()
    saved=response.ok()
    await gate
    await route.fulfill({response})
  })

  try {
    await form.getByRole('button',{name:'Сохранить название комплекса',exact:true}).press('Enter')
    await expect.poll(()=>saved).toBe(true)
    await expect(title).toBeVisible()
    await expect(count).toHaveText(`Совпадений: 1 из ${total}.`)
    await expect(date).toHaveValue(day)
  } finally { release() }
  await expect(count).toHaveText(`Совпадений: 0 из ${total}.`)
  await expect(title).toBeHidden()
  await expect(search).toBeFocused()
  await expect(search).toHaveValue(name)
  await search.fill(`  ${newName.toUpperCase()}  `)
  await expect(count).toHaveText(`Совпадений: 1 из ${total}.`)
  await expect(list.getByText(newName,{exact:true})).toBeVisible()
  await expect(date).toHaveValue(day)
  const rows=await (await page.request.get('/api/activity/routines')).json()
  expect(rows.find((row:{id:string})=>row.id===id)).toMatchObject({name:newName,items,revision:2})
  expect(writes).toEqual([`PUT ${path}`])
})

test('a late rename does not take focus from a different selected day', async ({page},info) => {
  if (info.project.name==='phone') await page.setViewportSize({width:320,height:720})
  const {name,id,items}=await seedRoutineOrder(page,info.project.name,'Ожидающий комплекс')
  const newName=`Переназванный состав ${info.project.name}`
  const date=page.getByLabel('День по Москве:')
  const region=page.getByRole('region',{name:'Комплексы упражнений'})
  const search=region.getByRole('searchbox',{name:'Поиск комплексов по названию'})
  const list=region.getByRole('list',{name:'Сохранённые комплексы',exact:true})
  const title=list.getByText(name,{exact:true})
  const path=`/api/activity/routines/${id}/name`
  await date.fill('1971-02-28')
  await search.fill(name)
  await title.click()
  await list.getByRole('button',{name:'Переименовать комплекс',exact:true}).click()
  const form=list.getByRole('form',{name:'Переименование комплекса'})
  await form.getByLabel('Новое название комплекса').fill(newName)

  let release=()=>{}
  const gate=new Promise<void>(resolve=>{release=resolve})
  let attempts=0
  await page.route(`**${path}`,async route=>{
    attempts++
    await gate
    await route.continue()
  })
  try {
    await form.getByRole('button',{name:'Сохранить название комплекса',exact:true}).click()
    await expect.poll(()=>attempts).toBe(1)
    await date.fill('1971-03-01')
    await date.focus()
    await expect(date).toBeFocused()
    await expect(title).toBeVisible()
  } finally { release() }
  await expect(region.getByText('Комплексы не найдены.',{exact:true})).toBeVisible()
  await expect(date).toBeFocused()
  await expect(date).toHaveValue('1971-03-01')
  await expect(search).toHaveValue(name)
  await search.fill(newName)
  await expect(list.getByText(newName,{exact:true})).toBeVisible()
  const rows=await (await page.request.get('/api/activity/routines')).json()
  expect(rows.find((row:{id:string})=>row.id===id)).toMatchObject({name:newName,items,revision:2})
  expect(attempts).toBe(1)
})

test('distinguishes empty routine history, a load failure, and a completion without minutes', async ({page},info) => {
  if (info.project.name==='phone') await page.setViewportSize({width:320,height:720})
  const {name,id}=await seedRoutineOrder(page,info.project.name,'Пустая история комплекса')
  const day=info.project.name==='phone'?'1986-05-04':'1986-04-04'
  const date=page.getByLabel('День по Москве:')
  await date.fill(day)
  const row=page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await row.getByText(name,{exact:true}).click()
  const mark=row.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})
  await expect(mark).toBeEnabled()
  const historyToggle=row.getByText('История выполнений',{exact:true})
  const history=row.getByRole('group',{name:'История выполнений',exact:true})
  const empty=history.getByRole('status').filter({hasText:'За этот период выполнений нет.'})
  const recent=history.getByRole('list',{name:'Недавние выполнения',exact:true})
  const writes:string[]=[]
  const path=`/api/activity/routines/${id}/completions`
  let failFirst=true
  let releaseFailure=()=>{}
  const failureGate=new Promise<void>(resolve=>{releaseFailure=resolve})
  await page.route(url=>url.pathname===path,async route=>{
    expect([...new URL(route.request().url()).searchParams]).toEqual([['end',day],['days','7']])
    if (!failFirst) return route.continue()
    failFirst=false
    await failureGate
    await route.fulfill({status:503})
  })
  page.on('request',req=>{
    const url=new URL(req.url())
    if (url.pathname.startsWith('/api/activity/') && req.method()!=='GET') writes.push(req.method())
  })

  try {
    await historyToggle.press('Enter')
    await expect(history.getByRole('status')).toHaveText('Загружаем историю выполнений…')
    await expect(empty).toHaveCount(0)
    await expect(recent).toHaveCount(0)
  } finally {
    releaseFailure()
  }
  await expect(history.getByRole('alert')).toHaveText('Не удалось загрузить историю выполнений.')
  await expect(empty).toHaveCount(0)
  await history.getByRole('button',{name:'Повторить загрузку истории'}).press('Enter')
  await expect(historyToggle).toBeFocused()
  await expect(empty).toBeVisible()
  await expect(history.getByRole('alert')).toHaveCount(0)
  await expect(recent).toHaveCount(0)
  expect(writes).toEqual([])

  await mark.click()
  await expect(recent.locator('time')).toHaveAttribute('datetime',day)
  await expect(recent.getByRole('listitem')).toHaveCount(1)
  await expect(recent.getByText('Длительность не указана',{exact:false})).toBeVisible()
  await expect(recent.getByText(/\b0 мин/)).toHaveCount(0)
  await expect(empty).toHaveCount(0)
  await row.getByRole('button',{name:'Снять отметку комплекса',exact:true}).click()
  await row.getByRole('button',{name:'Подтвердить снятие',exact:true}).click()
  await expect(empty).toBeVisible()
  await expect(recent).toHaveCount(0)
  await expect(date).toHaveValue(day)
  const confirmed=await page.request.get(`${path}?end=${day}&days=7`)
  expect(confirmed.ok()).toBe(true)
  expect((await confirmed.json()).completions).toEqual([])
  expect(writes).toEqual(['POST','POST'])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('marks the selected day while routine history is unavailable and retries only the history read', async ({page},info) => {
  if (info.project.name==='phone') await page.setViewportSize({width:320,height:720})
  const {name,id,headers}=await seedRoutineOrder(page,info.project.name,'История недоступна при отметке')
  const earlier='1977-08-31'
  const day='1977-09-01'
  const start='1977-08-26'
  const create='/api/activity/routine-completions'
  expect((await page.request.post(create,{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day:earlier,minutes:19,
  }})).ok()).toBe(true)
  const date=page.getByLabel('День по Москве:')
  await date.fill(day)
  const card=page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const toggle=card.getByText('История выполнений',{exact:true})
  const history=card.getByRole('group',{name:'История выполнений',exact:true})
  const alert=history.getByRole('alert')
  const range=history.getByText('Период по Москве:',{exact:false}).locator('time')
  const recent=history.getByRole('list',{name:'Недавние выполнения',exact:true})
  const empty=history.getByText('За этот период выполнений нет.',{exact:true})
  const path=`/api/activity/routines/${id}/completions`
  const reads:string[][]=[]
  const writes:{method:string;path:string;data:unknown}[]=[]
  let available=false
  await page.route(url=>url.pathname===path,async route=>{
    const url=new URL(route.request().url())
    reads.push([route.request().method(),url.searchParams.get('end')??'',url.searchParams.get('days')??''])
    if (!available) return route.fulfill({status:503})
    await route.continue()
  })
  page.on('request',req=>{
    const url=new URL(req.url())
    if (url.pathname.startsWith('/api/activity/')&&!['GET','HEAD'].includes(req.method())) {
      writes.push({method:req.method(),path:url.pathname,data:req.postDataJSON()})
    }
  })
  await toggle.press('Enter')
  await expect(alert).toHaveText('Не удалось загрузить историю выполнений.')
  await expect(range).toHaveText(['26.08.1977','01.09.1977'])
  await expect(empty).toHaveCount(0)
  const readsBeforeMark=reads.length
  await card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true}).click()
  await expect(card.getByText('Комплекс выполнен',{exact:true})).toBeVisible()
  await expect.poll(()=>reads.length).toBeGreaterThan(readsBeforeMark)
  await expect(alert).toHaveText('Не удалось загрузить историю выполнений.')
  await expect(recent).toHaveCount(0)
  await expect(empty).toHaveCount(0)
  await expect(range).toHaveText(['26.08.1977','01.09.1977'])
  const readsBeforeRetry=reads.length
  available=true
  await history.getByRole('button',{name:'Повторить загрузку истории',exact:true}).press('Enter')
  await expect(toggle).toBeFocused()
  await expect(alert).toHaveCount(0)
  await expect(recent.locator('time')).toHaveText(['01.09.1977','31.08.1977'])
  await expect(recent.getByText('19 мин',{exact:false})).toBeVisible()
  await expect(range).toHaveText(['26.08.1977','01.09.1977'])
  await expect(date).toHaveValue(day)
  expect(reads).toHaveLength(readsBeforeRetry+1)
  expect(reads.every(r=>r.join('/')===`GET/${day}/7`)).toBe(true)
  expect(writes).toEqual([{method:'POST',path:create,data:expect.objectContaining({routine_id:id,day})}])
  const stored=await (await page.request.get(`${path}?end=${day}&days=7`)).json()
  expect(stored).toMatchObject({start,end:day,routine_id:id})
  expect(stored.completions.map((row:{day:string})=>row.day)).toEqual([day,earlier])
})

test('keeps keyboard focus on the same saved snapshot without opening a neighboring routine', async ({page},info) => {
  const {name,id,items,entries,headers}=await seedRoutineOrder(page,info.project.name,'Фокус истории')
  const longName='ДлинноеНазвание'.repeat(7)
  const otherName=`Второй комплекс • фокус ${info.project.name}`
  const renamed=await page.request.put(`/api/activity/exercises/${entries[0].id}/name`,{headers,data:{
    operation_id:crypto.randomUUID(),expected_revision:1,name:longName,
  }})
  expect(renamed.ok()).toBe(true)
  const other=await page.request.post('/api/activity/routines',{headers,data:{
    operation_id:crypto.randomUUID(),name:otherName,items:[items[1]],
  }})
  expect(other.ok()).toBe(true)
  const otherId=(await other.json()).result_id
  const [day,prior,label]=info.project.name==='phone'
    ? ['1995-09-10','1995-09-09','09.09.1995']
    : ['1995-08-10','1995-08-09','09.08.1995']
  for (const [routineId,minutes] of [[id,7],[otherId,13]] as const) {
    expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
      operation_id:crypto.randomUUID(),routine_id:routineId,day:prior,minutes,
    }})).ok()).toBe(true)
  }
  await page.reload()
  const date=page.getByLabel('День по Москве:')
  await date.fill(day)
  const writes:string[]=[]
  page.on('request',req=>{
    const path=new URL(req.url()).pathname
    if (path.startsWith('/api/activity/') && req.method()!=='GET') writes.push(path)
  })
  const saved=page.getByRole('list',{name:'Сохранённые комплексы',exact:true})
  const card=saved.locator('details').filter({has:page.getByText(name,{exact:true})})
  const otherCard=saved.locator('details').filter({has:page.getByText(otherName,{exact:true})})
  await card.locator(':scope > summary').press('Enter')
  await otherCard.locator(':scope > summary').press('Enter')
  for (const row of [card,otherCard]) await row.getByText('История выполнений',{exact:true}).press('Enter')
  const history=card.getByRole('list',{name:'Недавние выполнения',exact:true})
  const otherHistory=otherCard.getByRole('list',{name:'Недавние выполнения',exact:true})
  const toggle=history.locator('summary').filter({hasText:label})
  const otherToggle=otherHistory.locator('summary').filter({hasText:label})
  const snapshot=history.getByRole('list',{name:'Состав на момент выполнения',exact:true})
  const otherSnapshot=otherHistory.getByRole('list',{name:'Состав на момент выполнения',exact:true})
  const jump=history.getByRole('button',{name:`Открыть день ${label}`,exact:true})
  await expect(toggle).toContainText('7 мин')
  await expect(otherToggle).toContainText('13 мин')
  await jump.focus()
  await page.keyboard.press('Shift+Tab')
  await expect(toggle).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(snapshot.getByText(longName,{exact:true})).toHaveCount(2)
  await expect(otherSnapshot).toHaveCount(0)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await page.keyboard.press('Enter')
  await expect(snapshot).toHaveCount(0)
  await expect(toggle).toBeFocused()
  await expect(otherSnapshot).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(jump).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(toggle).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(snapshot.getByText('· Плановое время: 30 сек',{exact:true})).toBeVisible()
  await expect(otherSnapshot).toHaveCount(0)
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([])
})

test('moves the inclusive seven-day routine history across New Year without writing', async ({page},info) => {
  const {name,id,headers}=await seedRoutineOrder(page,info.project.name,'Границы истории комплекса')
  const outside='1999-12-25'
  const first='1999-12-26'
  const last='2000-01-01'
  const later='2000-01-02'
  for (const [day,minutes] of [[last,12],[outside,8],[later,15],[first,6]] as const) {
    const saved=await page.request.post('/api/activity/routine-completions',{headers,data:{
      operation_id:crypto.randomUUID(),routine_id:id,day,minutes,
    }})
    expect(saved.ok()).toBe(true)
  }

  const writes:string[]=[]
  const queries:{end:string|null; days:string|null}[]=[]
  const path=`/api/activity/routines/${id}/completions`
  page.on('request',req=>{
    const url=new URL(req.url())
    if (url.pathname.startsWith('/api/') && !['GET','HEAD','OPTIONS'].includes(req.method())) writes.push(url.pathname)
    if (url.pathname===path && req.method()==='GET') {
      queries.push({end:url.searchParams.get('end'),days:url.searchParams.get('days')})
    }
  })
  const date=page.getByLabel('День по Москве:')
  await date.fill(last)
  const card=page.getByRole('list',{name:'Сохранённые комплексы',exact:true}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.locator(':scope > summary').press('Enter')
  await card.getByText('История выполнений',{exact:true}).press('Enter')
  const history=card.getByRole('group',{name:'История выполнений',exact:true})
  const range=history.getByText(/^Период по Москве:/).locator('time')
  const recent=history.getByRole('list',{name:'Недавние выполнения',exact:true})
  const rows=recent.getByRole('listitem').locator('summary')
  const expectWindow=async (day:string, start:string, labels:string[])=>{
    await expect(date).toHaveValue(day)
    const display=(value:string)=>value.split('-').reverse().join('.')
    await expect(range).toHaveText([display(start),display(day)])
    await expect(rows).toHaveText(labels)
    expect(queries).toContainEqual({end:day,days:'7'})
  }

  await expectWindow(last,first,['01.01.2000 · 12 мин','26.12.1999 · 6 мин'])
  await page.getByRole('button',{name:'Предыдущий день',exact:true}).press('Enter')
  await expectWindow('1999-12-31',outside,['26.12.1999 · 6 мин','25.12.1999 · 8 мин'])
  await page.getByRole('button',{name:'Следующий день',exact:true}).press('Enter')
  await expectWindow(last,first,['01.01.2000 · 12 мин','26.12.1999 · 6 мин'])

  await date.fill('1999-12-24')
  await expect(range).toHaveText(['18.12.1999','24.12.1999'])
  await expect(history.getByRole('status')).toHaveText('За этот период выполнений нет.')
  await expect(recent).toHaveCount(0)
  expect(queries).toContainEqual({end:'1999-12-24',days:'7'})
  expect(writes).toEqual([])
})

test('removing a walk leaves the same-day routine and its minutes in both activity periods', async ({page},info) => {
  const {name,id,headers}=await seedRoutineOrder(page,info.project.name,'Раздельные отметки активности')
  const [day,older,display]=info.project.name==='phone'
    ? ['1998-09-24','1998-09-04','24.09.1998']
    : ['1998-04-24','1998-04-04','24.04.1998']
  const walkPath='/api/activity/walk'
  for (const marked of [day,older]) {
    expect((await page.request.put(walkPath,{headers,data:{
      operation_id:crypto.randomUUID(),day:marked,walked:true,expected_revision:0,
    }})).ok()).toBe(true)
  }
  expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:crypto.randomUUID(),routine_id:id,day,minutes:23,
  }})).ok()).toBe(true)
  const completionPath=`/api/activity/routines/${id}/completion?day=${day}`
  const before=await page.request.get(completionPath)
  expect(before.ok()).toBe(true)
  const saved=await before.json()
  expect(saved).toMatchObject({completion:{id:expect.any(String),minutes:23,revision:1}})

  const writes:{method:string;path:string;data:unknown}[]=[]
  page.on('request',req=>{
    const {pathname}=new URL(req.url())
    if (pathname.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(req.method())) {
      writes.push({method:req.method(),path:pathname,data:req.postDataJSON()})
    }
  })
  const date=page.getByLabel('День по Москве:')
  await date.fill(day)
  const walk=page.getByRole('region',{name:'Прогулка',exact:true})
  const summary=walk.getByRole('region',{name:'Сводка активности',exact:true})
  const walks=summary.getByRole('group',{name:'Итоги прогулок',exact:true})
  const routines=summary.getByRole('group',{name:'Итоги комплексов',exact:true})
  const week=summary.getByRole('button',{name:'7 дней',exact:true})
  const month=summary.getByRole('button',{name:'30 дней',exact:true})
  const totals=async (count:number)=>{
    await expect(walks.getByRole('status')).toHaveText(`Дней с прогулкой: ${count}`)
    await expect(routines.getByText('Выполнено комплексов: 1',{exact:true})).toBeVisible()
    await expect(routines.getByText('Записано: 23 мин (для 1 из 1 выполнений)',{exact:true})).toBeVisible()
  }
  await summary.getByRole('button',{name:'Сводка активности',exact:true}).press('Enter')
  await expect(week).toHaveAttribute('aria-pressed','true')
  await totals(1)
  await month.press('Enter')
  await expect(month).toHaveAttribute('aria-pressed','true')
  await totals(2)

  await walk.getByRole('button',{name:'Снять отметку прогулки',exact:true}).press('Enter')
  await expect(walk.getByRole('button',{name:'Отметить прогулку',exact:true})).toBeEnabled()
  await expect(month).toHaveAttribute('aria-pressed','true')
  await totals(1)
  await week.press('Enter')
  await expect(week).toHaveAttribute('aria-pressed','true')
  await totals(0)

  const card=page.getByRole('list',{name:'Сохранённые комплексы',exact:true}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.locator(':scope > summary').press('Enter')
  await expect(card.getByText('Длительность: 23 мин',{exact:true})).toBeVisible()
  await card.getByText('История выполнений',{exact:true}).press('Enter')
  const recent=card.getByRole('list',{name:'Недавние выполнения',exact:true})
  await expect(recent.locator('summary')).toHaveText([`${display} · 23 мин`])
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([{method:'PUT',path:walkPath,data:{
    operation_id:expect.any(String),day,walked:false,expected_revision:1,
  }}])
  const after=await page.request.get(completionPath)
  expect(after.ok()).toBe(true)
  expect(await after.json()).toEqual(saved)
})

test('keeps histories separate when a routine is filtered out during its request', async ({page},info) => {
  const marker=`История при поиске ${crypto.randomUUID().slice(0,8)}`
  const {name,id,items,headers}=await seedRoutineOrder(page,info.project.name,marker)
  const otherName=`${name} Вторая`
  const created=await page.request.post('/api/activity/routines',{headers,data:{
    operation_id:crypto.randomUUID(),name:otherName,items:[items[1]],
  }})
  expect(created.ok()).toBe(true)
  const otherId=(await created.json()).result_id as string
  const day='2002-05-04'
  for (const [routineId,minutes] of [[id,7],[otherId,13]] as const) {
    expect((await page.request.post('/api/activity/routine-completions',{headers,data:{
      operation_id:crypto.randomUUID(),routine_id:routineId,day:'2002-05-03',minutes,
    }})).ok()).toBe(true)
  }
  await page.reload()
  const date=page.getByLabel('День по Москве:')
  await date.fill(day)
  const saved=page.getByRole('list',{name:'Сохранённые комплексы',exact:true})
  const card=(title:string)=>saved.locator('details').filter({has:page.getByText(title,{exact:true})})
  const first=card(name)
  const second=card(otherName)
  const recent=(row:ReturnType<typeof card>)=>row.getByRole('list',{name:'Недавние выполнения',exact:true})
  const search=page.getByLabel('Поиск комплексов по названию',{exact:true})
  const firstPath=`/api/activity/routines/${id}/completions`
  const secondPath=`/api/activity/routines/${otherId}/completions`
  const matches=(url:URL)=>url.pathname===firstPath && url.searchParams.get('end')===day
  let release:()=>void=()=>{}
  const gate=new Promise<void>(resolve=>{release=resolve})
  await page.route(matches,async route=>{
    const response=await route.fetch()
    await gate
    await route.fulfill({response})
  },{times:1})
  const writes:string[]=[]
  page.on('request',req=>{
    const path=new URL(req.url()).pathname
    if (path.startsWith('/api/activity/')&&!['GET','HEAD'].includes(req.method())) writes.push(path)
  })
  const historyRequest=page.waitForRequest(req=>req.method()==='GET' && matches(new URL(req.url())))
  const historyResponse=page.waitForResponse(res=>matches(new URL(res.url())))
  try {
    await first.locator(':scope > summary').press('Enter')
    await first.getByText('История выполнений',{exact:true}).press('Enter')
    expect(new URL((await historyRequest).url()).searchParams.get('days')).toBe('7')
    await search.fill(otherName)
    await expect(first).toBeHidden()
    const otherLoaded=page.waitForResponse(res=>{
      const url=new URL(res.url())
      return url.pathname===secondPath && url.searchParams.get('end')===day && url.searchParams.get('days')==='7'
    })
    await second.locator(':scope > summary').press('Enter')
    await second.getByText('История выполнений',{exact:true}).press('Enter')
    expect((await otherLoaded).ok()).toBe(true)
    await expect(recent(second)).toContainText('13 мин')
    await expect(recent(second)).not.toContainText('7 мин')
  } finally {release()}
  expect((await historyResponse).ok()).toBe(true)
  await expect(first).toBeHidden()
  await expect(recent(second)).toContainText('13 мин')
  await expect(recent(second)).not.toContainText('7 мин')
  await search.fill(marker)
  await expect(recent(first)).toContainText('7 мин')
  await expect(recent(first)).not.toContainText('13 мин')
  await expect(recent(second)).toContainText('13 мин')
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([])
})
