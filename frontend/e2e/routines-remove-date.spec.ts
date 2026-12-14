import {expect, test} from '@playwright/test'
test.use({timezoneId:'Pacific/Honolulu'})

test('removal confirmation separates the Moscow day from the linked habit warning',async({page})=>{
  await page.setViewportSize({width:320,height:740})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date=page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  const headers={Origin:'https://localhost:5173','X-CSRF-Token':(await(await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const today=(await(await page.request.get('/api/habits/marks')).json()).day as string
  const other=new Date(Date.parse(today)-86_400_000).toISOString().slice(0,10)
  const tag=crypto.randomUUID().slice(0,8), name=`Разминка ${tag}`, habit=`Связь ${tag}`
  const create=async(path:string,data:object)=>{
    const response=await page.request.post(path,{headers,data:{operation_id:crypto.randomUUID(),...data}})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const exercise=await create('/api/activity/exercises',{name:`Шаг ${tag}`,kind:'check'})
  const routine=await create('/api/activity/routines',{name,items:[{exercise_id:exercise}]})
  const linked=await create('/api/habits',{name:habit,kind:'check'})
  const left=await create('/api/activity/routine-completions',{routine_id:routine,day:today,habit_id:linked})
  const removed=await create('/api/activity/routine-completions',{routine_id:routine,day:other})
  await page.reload()
  const card=page.getByRole('list',{name:'Сохранённые комплексы'}).getByRole('listitem')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const remove=card.getByRole('button',{name:'Снять отметку комплекса',exact:true})
  const group=card.getByRole('group',{name:'Подтверждение снятия отметки комплекса'})
  const keep=group.getByRole('button',{name:'Оставить отметку',exact:true})
  const when=group.locator('time')
  const writes:unknown[]=[]
  await page.route('**/api/activity/routine-completions/cancel',route=>{
    writes.push(route.request().postDataJSON())
    return route.continue()
  })
  const checkDate=async(day:string)=>{
    const value=day.split('-').reverse().join('.')
    await expect(when).toHaveAttribute('datetime',day)
    await expect(when).toHaveText(value)
    await expect(group).toHaveAccessibleDescription(`Дата отметки по Москве: ${value}`)
    await expect(keep).toBeFocused()
  }
  await date.fill(today)
  await remove.click()
  await checkDate(today)
  await expect(group.getByText(`Также будет снята отметка привычки ${habit}.`,{exact:true})).toBeVisible()
  await keep.press('Enter')
  await expect(remove).toBeFocused()
  expect(writes).toEqual([])
  await date.fill(other)
  await remove.click()
  await checkDate(other)
  await expect(group.getByText('Также будет снята отметка привычки',{exact:false})).toHaveCount(0)
  await group.getByRole('button',{name:'Подтвердить снятие',exact:true}).click()
  await expect(card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})).toBeEnabled()
  expect(writes).toEqual([{operation_id:expect.any(String),completion_id:removed,expected_revision:1}])
  for(const [day,completion] of [[today,{id:left}],[other,null]] as const){
    const r=await page.request.get(`/api/activity/routines/${routine}/completion?day=${day}`)
    expect(await r.json()).toMatchObject({completion})
  }
  await expect(date).toHaveValue(other)
})
