import {expect, test} from '@playwright/test'

test('counts repeated positions in a copied draft and resets after cancellation without saving', async ({page})=>{
  await page.setViewportSize({width:320,height:740})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date=page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  const token=(await (await page.request.get('/api/auth/csrf')).json()).csrf_token
  const headers={Origin:'https://localhost:5173','X-CSRF-Token':token}
  const tag=crypto.randomUUID().slice(0,8)
  const name=`Комплекс ${tag}`
  const exercise=await page.request.post('/api/activity/exercises',{headers,data:{
    operation_id:crypto.randomUUID(),name:`Шаг ${tag}`,kind:'repetitions',
  }})
  expect(exercise.ok()).toBe(true)
  const id=(await exercise.json()).result_id
  const created=await page.request.post('/api/activity/routines',{headers,data:{
    operation_id:crypto.randomUUID(),name,items:[
      {exercise_id:id,planned_count:2},{exercise_id:id,planned_count:3},
    ],
  }})
  expect(created.ok()).toBe(true)
  const read=async()=> {
    const response=await page.request.get('/api/activity/routines')
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const before=await read()
  await page.reload()
  const day='2009-01-21'
  await date.fill(day)
  const section=page.getByRole('region',{name:'Комплексы упражнений'})
  const start=section.getByRole('button',{name:'Создать комплекс',exact:true})
  const card=section.getByRole('list',{name:'Сохранённые комплексы'}).getByRole('listitem')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const copy=card.getByRole('button',{name:'Скопировать состав в новый комплекс',exact:true})
  const form=section.getByRole('form',{name:'Новый комплекс'})
  const count=form.getByRole('status')
  const rows=form.getByRole('list',{name:'Состав нового комплекса'}).getByRole('listitem')
  const writes:string[]=[]
  page.on('request',r=>{
    if(new URL(r.url()).pathname.startsWith('/api/activity/')&&!['GET','HEAD','OPTIONS'].includes(r.method())) writes.push(r.method())
  })
  await copy.click()
  await expect(count).toHaveText('Позиций в черновике: 2')
  await expect(rows).toHaveCount(2)
  await form.getByLabel('Упражнение из каталога').selectOption(id)
  await form.getByRole('button',{name:'Добавить в комплекс',exact:true}).click()
  await expect(count).toHaveText('Позиций в черновике: 3')
  for(const n of [2,1,0]){
    await form.getByRole('button',{name:'Убрать упражнение 1 из комплекса',exact:true}).click()
    await expect(count).toHaveText(`Позиций в черновике: ${n}`)
    await expect(rows).toHaveCount(n)
  }
  await form.getByRole('button',{name:'Отменить создание комплекса',exact:true}).click()
  await expect(count).toHaveCount(0)
  await start.click()
  await expect(count).toHaveText('Позиций в черновике: 0')
  await expect(rows).toHaveCount(0)
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([])
  expect(await read()).toEqual(before)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
