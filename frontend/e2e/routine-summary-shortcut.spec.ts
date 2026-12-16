import { expect, test } from '@playwright/test'

test('opens the exact saved routine from the activity summary without recording or changing its range',async({page},info)=>{
  if(info.project.name==='phone') await page.setViewportSize({width:320,height:720})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date=page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  const headers={Origin:'https://localhost:5173',
    'X-CSRF-Token':(await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const createExercise=await page.request.post('/api/activity/exercises',{headers,data:{
    operation_id:crypto.randomUUID(),name:`Синтетическая планка – ${info.project.name}`,kind:'time',
  }})
  expect(createExercise.ok()).toBe(true)
  const exerciseId=(await createExercise.json()).result_id
  const prefix=`Комплекс перехода – ${info.project.name}`
  const targetName=`${prefix} второй`
  const names=[prefix,targetName]
  const ids:string[]=[]
  for(const name of names) {
    const saved=await page.request.post('/api/activity/routines',{headers,data:{
      operation_id:crypto.randomUUID(),name,items:[{exercise_id:exerciseId,planned_count:30}],
    }})
    expect(saved.ok()).toBe(true)
    ids.push((await saved.json()).result_id)
  }
  await page.reload()
  const day='2016-01-30'
  await date.fill(day)
  const catalog=page.getByRole('region',{name:'Комплексы упражнений',exact:true})
  const search=catalog.getByRole('searchbox',{name:'Поиск комплексов по названию'})
  await search.fill('не совпадает ни с одним')
  await expect(catalog.getByText('Комплексы не найдены.',{exact:true})).toBeVisible()

  const activity=page.getByRole('region',{name:'Сводка активности',exact:true})
  await activity.getByRole('button',{name:'Сводка активности',exact:true}).click()
  const month=activity.getByRole('button',{name:'30 дней',exact:true})
  await month.click()
  const select=activity.getByLabel('Комплекс в каталоге',{exact:true})
  const open=activity.getByRole('button',{name:'Открыть выбранный комплекс',exact:true})
  await expect(open).toBeDisabled()
  await select.selectOption(ids[1])
  await expect(select.locator('option:checked')).toHaveText(targetName)

  const writes:string[]=[]
  page.on('request',req=>{
    if (new URL(req.url()).pathname.startsWith('/api/') && !['GET','HEAD'].includes(req.method())) writes.push(req.method())
  })
  await open.press('Enter')
  const targetSummary=catalog.locator('summary').filter({has:page.getByText(targetName,{exact:true})})
  const otherSummary=catalog.locator('summary').filter({has:page.getByText(prefix,{exact:true})})
  await expect(targetSummary).toBeFocused()
  await expect(targetSummary.locator('..')).toHaveAttribute('open','')
  await expect(otherSummary.locator('..')).not.toHaveAttribute('open')
  await expect(search).toHaveValue('')
  await expect(date).toHaveValue(day)
  await expect(month).toHaveAttribute('aria-pressed','true')
  await expect(select).toHaveValue(ids[1])
  await expect(activity.getByText('Выполнено комплексов: 0',{exact:true})).toBeVisible()
  await expect(targetSummary.locator('..').getByRole('button',{name:'Отметить выполнение комплекса',exact:true})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  expect(writes).toEqual([])
})
