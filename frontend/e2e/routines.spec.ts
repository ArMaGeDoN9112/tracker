import { expect, test } from '@playwright/test'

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
