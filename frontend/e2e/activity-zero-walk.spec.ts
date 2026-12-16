import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps real zero walks separate from saved routines on both summary periods', async ({page},info) => {
  await page.setViewportSize({width:320,height:720})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date=page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  const headers={Origin:'https://localhost:5173',
    'X-CSRF-Token':(await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const year=info.project.name==='phone'?'1988':'1987'
  const day=`${year}-04-04`
  const exercise=await page.request.post('/api/activity/exercises',{headers,data:{
    operation_id:randomUUID(),name:`Разминка ${randomUUID().slice(0,8)}`,kind:'check',
  }})
  expect(exercise.ok()).toBe(true)
  const routine=await page.request.post('/api/activity/routines',{headers,data:{
    operation_id:randomUUID(),name:`Комплекс ${randomUUID().slice(0,8)}`,
    items:[{exercise_id:(await exercise.json()).result_id,planned_count:null}],
  }})
  expect(routine.ok()).toBe(true)
  const routineId=(await routine.json()).result_id
  for (const [savedDay,minutes] of [[`${year}-03-20`,14],[`${year}-04-02`,null]] as const) {
    const saved=await page.request.post('/api/activity/routine-completions',{headers,data:{
      operation_id:randomUUID(),routine_id:routineId,day:savedDay,minutes,
    }})
    expect(saved.ok()).toBe(true)
  }

  await page.reload()
  await date.fill(day)
  const walk=page.getByRole('region',{name:'Прогулка',exact:true})
  const markWalk=walk.getByRole('button',{name:'Отметить прогулку',exact:true})
  await expect(markWalk).toBeEnabled()
  const summary=walk.getByRole('region',{name:'Сводка активности',exact:true})
  const walkTotals=summary.getByRole('group',{name:'Итоги прогулок',exact:true})
  const routineTotals=summary.getByRole('group',{name:'Итоги комплексов',exact:true})
  const range=summary.getByText(/^Период по Москве:/).locator('time')
  const writes:string[]=[]
  page.on('request',req=>{
    const path=new URL(req.url()).pathname
    if (path.startsWith('/api/') && !['GET','HEAD','OPTIONS'].includes(req.method())) writes.push(path)
  })

  for (const [days,buttonName] of [[7,'Сводка активности'],[30,'30 дней'],[7,'7 дней']] as const) {
    const watched=(path:string)=>page.waitForResponse(response=>{
      const url=new URL(response.url())
      return response.request().method()==='GET' && url.pathname===path
        && url.searchParams.get('end')===day && url.searchParams.get('days')===String(days)
    })
    const [walkResponse,routineResponse]=await Promise.all([
      watched('/api/activity/walk/summary'),
      watched('/api/activity/routine-completions/summary'),
      summary.getByRole('button',{name:buttonName,exact:true}).click(),
    ])
    const isMonth=days===30
    const start=isMonth?'03-06':'03-29'
    expect(walkResponse.ok()).toBe(true)
    expect(routineResponse.ok()).toBe(true)
    expect(await walkResponse.json()).toMatchObject({start:`${year}-${start}`,end:day,walk_days:0})
    expect(await routineResponse.json()).toMatchObject({
      start:`${year}-${start}`,end:day,completions:isMonth?2:1,completions_with_minutes:isMonth?1:0,
      total_minutes:isMonth?14:null,
    })
    await expect(walkTotals.getByRole('status')).toHaveText('Дней с прогулкой: 0')
    await expect(routineTotals.getByText(`Выполнено комплексов: ${isMonth?2:1}`,{exact:true})).toBeVisible()
    await expect(routineTotals.getByText(isMonth?'Записано: 14 мин (для 1 из 2 выполнений)':
      'Длительность не указана',{exact:true})).toBeVisible()
    await expect(range).toHaveText([`${isMonth?'06':'29'}.03.${year}`,`04.04.${year}`])
    await expect(summary.getByRole('button',{name:`${days} дней`,exact:true})).toHaveAttribute('aria-pressed','true')
    await expect(date).toHaveValue(day)
    await expect(markWalk).toBeEnabled()
  }
  expect(writes).toEqual([])
})
