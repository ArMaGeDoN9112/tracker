import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps the empty routine history when an older Moscow date answers late', async ({page}) => {
  await page.setViewportSize({width:320,height:720})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date=page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  const headers={Origin:'https://localhost:5173',
    'X-CSRF-Token':(await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const name=`Комплекс для истории ${randomUUID().slice(0,8)}`
  const exercise=await page.request.post('/api/activity/exercises',{headers,data:{
    operation_id:randomUUID(),name:`Упражнение • ${name}`,kind:'check',
  }})
  expect(exercise.ok()).toBe(true)
  const routine=await page.request.post('/api/activity/routines',{headers,data:{
    operation_id:randomUUID(),name,items:[{exercise_id:(await exercise.json()).result_id,planned_count:null}],
  }})
  expect(routine.ok()).toBe(true)
  const routineId=(await routine.json()).result_id
  const older='1997-12-24'
  const newer='1998-01-01'
  const completion=await page.request.post('/api/activity/routine-completions',{headers,data:{
    operation_id:randomUUID(),routine_id:routineId,day:older,minutes:17,
  }})
  expect(completion.ok()).toBe(true)

  await page.reload()
  await date.fill(older)
  const card=page.getByRole('list',{name:'Сохранённые комплексы',exact:true}).locator(':scope > li > details')
    .filter({has:page.getByText(name,{exact:true})})
  await card.locator(':scope > summary').press('Enter')
  await expect(card.getByText('Комплекс выполнен',{exact:true})).toBeVisible()
  const history=card.getByRole('group',{name:'История выполнений',exact:true})
  const range=history.getByText(/^Период по Москве:/).locator('time')
  const rows=history.getByRole('list',{name:'Недавние выполнения',exact:true})
  const path=`/api/activity/routines/${routineId}/completions`
  const writes:string[]=[]
  page.on('request',req=>{
    const url=new URL(req.url())
    if (url.pathname.startsWith('/api/') && !['GET','HEAD','OPTIONS'].includes(req.method())) writes.push(url.pathname)
  })
  let releaseOlder!:()=>void
  const hold=new Promise<void>(resolve=>{releaseOlder=resolve})
  let fetchedOlder=false
  let releasedOlder=false
  let intercepted=false
  await page.route(url=>url.pathname===path,async route=>{
    const query=new URL(route.request().url()).searchParams
    if (query.get('end')!==older || intercepted) return route.continue()
    intercepted=true
    expect(query.get('days')).toBe('7')
    const response=await route.fetch()
    expect(response.ok()).toBe(true)
    expect(await response.json()).toMatchObject({
      routine_id:routineId,end:older,completions:[{day:older,minutes:17}],
    })
    fetchedOlder=true
    await hold
    // Navigation may cancel the request. Release the real response either way,
    // without synthesizing a success for the empty window.
    try {
      await route.fulfill({response})
    } finally {
      releasedOlder=true
    }
  })
  try {
    await card.getByText('История выполнений',{exact:true}).press('Enter')
    await expect.poll(()=>fetchedOlder).toBe(true)
    await expect(history.getByRole('status')).toHaveText('Загружаем историю выполнений…')
    await expect(range).toHaveText(['18.12.1997','24.12.1997'])
    await date.fill(newer)
    await expect(range).toHaveText(['26.12.1997','01.01.1998'])
    await expect(history.getByRole('status')).toHaveText('За этот период выполнений нет.')
    const mark=card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})
    await expect(mark).toBeEnabled()
    releaseOlder()
    await expect.poll(()=>releasedOlder).toBe(true)
    await expect(history.getByRole('status')).toHaveText('За этот период выполнений нет.')
    await expect(history.getByRole('alert')).toHaveCount(0)
    await expect(rows).toHaveCount(0)
    await expect(range).toHaveText(['26.12.1997','01.01.1998'])
    await expect(date).toHaveValue(newer)
    await expect(mark).toBeEnabled()
    await expect(card.getByText('Комплекс выполнен',{exact:true})).toHaveCount(0)

    await date.fill(older)
    await expect(rows.getByText('24.12.1997 · 17 мин',{exact:true})).toBeVisible()
    await expect(card.getByText('Комплекс выполнен',{exact:true})).toBeVisible()
    expect(writes).toEqual([])
  } finally {
    releaseOlder()
  }
})
