import { expect, test } from '@playwright/test'

test('requires a new habit choice after another tab occupies the selected ID', async ({page,context},info) => {
  await page.setViewportSize({width:320,height:720})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  await expect(page.getByLabel('День по Москве:')).toBeVisible()
  const headers={Origin:'https://localhost:5173',
    'X-CSRF-Token':(await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const name='Комплекс для повторного выбора '+info.project.name
  const exercise=await page.request.post('/api/activity/exercises',{headers,data:{
    operation_id:crypto.randomUUID(),name:'Тестовая планка '+info.project.name,kind:'time',
  }})
  expect(exercise.ok()).toBe(true)
  const routine=await page.request.post('/api/activity/routines',{headers,data:{
    operation_id:crypto.randomUUID(),name,items:[{exercise_id:(await exercise.json()).result_id,planned_count:30}],
  }})
  expect(routine.ok()).toBe(true)
  const id=(await routine.json()).result_id as string
  const today=(await (await page.request.get('/api/habits/marks')).json()).day as string
  async function add(description:string) {
    const result=await page.request.post('/api/habits',{headers,data:{
      operation_id:crypto.randomUUID(),name:'Два варианта '+info.project.name,description,kind:'check',
    }})
    expect(result.ok()).toBe(true)
    return (await result.json()).result_id as string
  }
  const picked=await add('Первая')
  const other=await add('Вторая')
  const writes:unknown[]=[]
  page.on('request',req=>{
    if(/^\/api\/(activity|habits)(\/|$)/.test(new URL(req.url()).pathname)&&req.method()!=='GET')writes.push(req.postDataJSON())
  })
  await page.reload()
  const card=page.getByRole('list',{name:'Сохранённые комплексы'}).getByRole('listitem')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const trigger=card.getByText('Привычки для связи с комплексом',{exact:true})
  const picker=card.getByLabel('Доступная привычка')
  const save=card.getByRole('button',{name:'Отметить комплекс и привычку',exact:true})
  const hint=card.getByText(/Выбранная привычка больше недоступна/)
  await expect(trigger).toBeVisible()
  await trigger.click()
  await picker.selectOption(picked)
  await expect(save).toBeEnabled()
  await expect(hint).toHaveCount(0)

  const second=await context.newPage()
  await second.goto('/?section=habits')
  await expect(second.getByLabel('День по Москве:')).toHaveValue(today)
  const posted=await second.request.post(`/api/habits/${picked}/marks`,{headers,data:{
    operation_id:crypto.randomUUID(),day:today,status:'not_done',expected_revision:0,
  }})
  expect(posted.ok()).toBe(true)
  await second.close()
  const refresh=page.getByRole('group',{name:'День привычек',exact:true}).getByRole('button',{name:'Обновить',exact:true})
  if(info.project.name==='phone')await refresh.tap()
  else await refresh.press('Enter')
  await expect(hint).toBeVisible()
  await expect(picker.locator(`option[value="${picked}"]`)).toHaveCount(0)
  await expect(picker.locator(`option[value="${other}"]`)).toHaveCount(1)
  await expect(picker).toHaveValue('')
  await expect(save).toBeDisabled()
  await expect(page.getByLabel('День по Москве:')).toHaveValue(today)
  expect(writes).toEqual([])
  expect((await (await page.request.get(`/api/activity/routines/${id}/completion?day=${today}`)).json()).completion).toBeNull()
  const marks=await (await page.request.get(`/api/habits/marks?day=${today}`)).json()
  expect(marks.marks.filter((mark:{habit_id:string})=>[picked,other].includes(mark.habit_id)))
    .toMatchObject([{habit_id:picked,status:'not_done'}])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)

  await picker.selectOption(other)
  await expect(hint).toHaveCount(0)
  await expect(save).toBeEnabled()
  expect(writes).toEqual([])
})
