import {expect, test} from '@playwright/test'

test('distinguishes same-name routines by composition and opens exactly their own history', async ({page}) => {
  await page.setViewportSize({width:320,height:780})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date=page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  const headers={Origin:'https://localhost:5173','X-CSRF-Token':
    (await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const create=async (path:string, data:Record<string,unknown>)=>{
    const response=await page.request.post(`/api/activity/${path}`,{headers,data:{
      operation_id:crypto.randomUUID(),...data}})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const tag=crypto.randomUUID().slice(0,8), name=`Разминка ${tag}`
  const common=await create('exercises',{name:`Шаг ${tag}`,kind:'check'})
  const ends=[`Планка ${tag}`,`Мост ${tag}`]
  const ids:string[]=[]
  const dates=['2012-07-14','2012-07-15']
  const end='2012-07-16'
  for (const [index, exerciseName] of ends.entries()) {
    const exercise=await create('exercises',{name:exerciseName,kind:'time'})
    const routine=await create('routines',{name,items:[
      {exercise_id:common,planned_count:null},{exercise_id:exercise,planned_count:30},
    ]})
    ids.push(routine)
    await create('routine-completions',{routine_id:routine,day:dates[index]})
  }
  await page.reload()
  await date.fill(end)
  const activity=page.getByRole('region',{name:'Сводка активности',exact:true})
  await activity.getByRole('button',{name:'Сводка активности',exact:true}).click()
  const select=activity.getByLabel('Комплекс в каталоге',{exact:true})
  const open=activity.getByRole('button',{name:'Открыть выбранный комплекс',exact:true})
  const writes:string[]=[]
  page.on('request',req=>{
    if(new URL(req.url()).pathname.startsWith('/api/activity/')&&!['GET','HEAD','OPTIONS'].includes(req.method())) writes.push(req.method())
  })
  for (const [index,id] of ids.entries()) {
    await select.selectOption(id)
    await expect(select.locator('option:checked')).toHaveText(`${name} · Вариант ${index+1} · позиция 2: ${ends[index]} · 30 сек`)
    await open.press('Enter')
    const summary=page.locator(`[id="routine-card-summary-${id}"]`)
    await expect(summary).toBeFocused()
    const card=summary.locator('..')
    await card.getByText('История выполнений',{exact:true}).press('Enter')
    const history=card.getByRole('group',{name:'История выполнений',exact:true})
    await expect(history.getByText(`Комплекс: ${name} · Вариант ${index+1} · позиция 2: ${ends[index]} · 30 сек (текущий состав)`,{exact:true})).toBeVisible()
    const rows=history.getByRole('list',{name:'Недавние выполнения',exact:true})
    await expect(rows.locator('time')).toHaveAttribute('datetime',dates[index])
    await expect(rows.locator('time')).toHaveCount(1)
    await rows.locator('summary').press('Enter')
    await expect(rows.getByRole('list',{name:'Состав на момент выполнения',exact:true}))
      .toContainText(`${ends[index]} · Плановое время: 30 сек`)
    await expect(rows).not.toContainText(ends[1-index])
  }
  await expect(date).toHaveValue(end)
  expect(writes).toEqual([])
})
