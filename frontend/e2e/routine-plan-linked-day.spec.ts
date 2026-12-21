import { expect, test } from '@playwright/test'

test('retrying a routine plan on another day preserves the original linked mark', async ({page}) => {
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date = page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = {Origin:'https://localhost:5173','X-CSRF-Token':(await csrf.json()).csrf_token}
  const create = async (path:string, data:Record<string,unknown>) => {
    const response = await page.request.post(path,{headers,data:{operation_id:crypto.randomUUID(),...data}})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const get = async (path:string) => {
    const response = await page.request.get(path)
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const suffix = crypto.randomUUID().slice(0,8)
  const habitId = await create('/api/habits',{name:`Привычка ${suffix}`,kind:'check'})
  const exerciseName = `Планка ${suffix}`
  const exerciseId = await create('/api/activity/exercises',{name:exerciseName,kind:'time'})
  const name = `Комплекс ${suffix}`
  const routines = '/api/activity/routines'
  const id = await create(routines,{name,items:[{exercise_id:exerciseId,planned_count:30}]})
  const originalDay = (await get('/api/habits/marks')).day as string
  const otherDay = new Date(Date.parse(originalDay)-86_400_000).toISOString().slice(0,10)
  const completionId = await create('/api/activity/routine-completions',{
    routine_id:id,day:originalDay,habit_id:habitId,minutes:12,
  })

  const readDay = async (day:string) => {
    const {completion} = await get(`${routines}/${id}/completion?day=${day}`)
    const {marks} = await get(`/api/habits/marks?day=${day}`)
    return {completion,marks:marks.filter((mark:{habit_id:string})=>mark.habit_id===habitId)}
  }
  const history = await readDay(originalDay)
  expect(history.completion).toMatchObject({
    id:completionId,habit_id:habitId,minutes:12,snapshot:{items:[{exercise_id:exerciseId,planned_count:30}]},
  })
  expect(history.marks).toMatchObject([{
    id:completionId,completion_id:completionId,day:originalDay,source:'routine_completion',status:'done',
  }])
  expect(await readDay(otherDay)).toEqual({completion:null,marks:[]})

  await page.reload()
  await date.fill(originalDay)
  const card = page.getByRole('list',{name:'Сохранённые комплексы'}).locator('details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.getByText(name,{exact:true}).click()
  const attempts: unknown[] = []
  const receipts: unknown[] = []
  const path = `${routines}/${id}/items`
  await page.route(`**${path}`,async route=>{
    if (route.request().method()!=='PUT') return route.continue()
    attempts.push(route.request().postDataJSON())
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    receipts.push(await response.json())
    if (attempts.length===1) return route.abort('failed')
    return route.fulfill({response})
  })
  const writes:string[] = []
  page.on('request',req=>{
    const route = new URL(req.url()).pathname
    if (/^\/api\/(activity|habits)(\/|$)/.test(route) && req.method()!=='GET') {
      writes.push(`${req.method()} ${route}`)
    }
  })
  await card.getByRole('button',{name:'Изменить план',exact:true}).click()
  const form = card.getByRole('form',{name:'План упражнений',exact:true})
  await form.getByLabel('План 1 (сек, необязательно)',{exact:true}).fill('45')
  await form.getByRole('button',{name:'Сохранить план',exact:true}).click()
  await expect(form.getByRole('alert')).toContainText('Не удалось подтвердить')
  await date.fill(otherDay)
  await form.getByRole('button',{name:'Повторить сохранение плана',exact:true}).click()
  await expect(page.getByText('План упражнений сохранён.',{exact:true})).toBeVisible()
  await expect(date).toHaveValue(otherDay)
  expect(attempts).toEqual([{
    operation_id:expect.any(String),expected_revision:1,items:[{exercise_id:exerciseId,planned_count:45}],
  },attempts[0]])
  expect(receipts).toMatchObject([
    {result_id:id,revision:2,replayed:false},{result_id:id,revision:2,replayed:true},
  ])
  const catalogue = await get(routines)
  expect(catalogue.find((routine:{id:string})=>routine.id===id)).toMatchObject({
    revision:2,items:[{exercise_id:exerciseId,planned_count:45}],
  })
  expect(await readDay(originalDay)).toEqual(history)
  expect(await readDay(otherDay)).toEqual({completion:null,marks:[]})
  expect(writes).toEqual([`PUT ${path}`,`PUT ${path}`])
})
