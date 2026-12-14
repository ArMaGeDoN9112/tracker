import {expect, test} from '@playwright/test'

test('reorders copied positions with distinct plans without changing the source or its history', async ({page}) => {
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date=page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  const day='2011-06-11', tag=crypto.randomUUID().slice(0,8)
  const headers={ Origin:'https://localhost:5173', 'X-CSRF-Token':
    (await (await page.request.get('/api/auth/csrf')).json()).csrf_token }
  const create=async(path:string,data:object)=>{
    const r=await page.request.post(path,{headers,data:{operation_id:crypto.randomUUID(),...data}})
    expect(r.ok()).toBe(true)
    return (await r.json()).result_id as string
  }
  const a=await create('/api/activity/exercises',{name:`Шаг ${tag}`,kind:'repetitions'})
  const b=await create('/api/activity/exercises',{name:`Пауза ${tag}`,kind:'time'})
  const initial=[
    {exercise_id:a,planned_count:2},{exercise_id:b,planned_count:7},{exercise_id:a,planned_count:5},
  ]
  const source=`Источник ${tag}`, copy=`Копия ${tag}`
  const routine=await create('/api/activity/routines',{name:source,items:initial})
  await create('/api/activity/routine-completions',{routine_id:routine,day,minutes:3})
  const read=async(path:string)=>{
    const r=await page.request.get(path)
    expect(r.ok()).toBe(true)
    return r.json()
  }
  const completionPath=`/api/activity/routines/${routine}/completion?day=${day}`
  const oldCompletion=await read(completionPath)
  const oldRoutines=await read('/api/activity/routines')
  await page.reload()
  await date.fill(day)
  const section=page.getByRole('region',{name:'Комплексы упражнений'})
  await section.getByText(source,{exact:true}).click()
  await section.getByRole('button',{name:'Скопировать состав в новый комплекс',exact:true}).click()
  const form=section.getByRole('form',{name:'Новый комплекс'})
  const plans=form.getByRole('list',{name:'Состав нового комплекса'}).locator('input')
  const up=(n:number)=>form.getByRole('button',{name:`Поднять упражнение ${n} в черновике`,exact:true})
  const down=(n:number)=>form.getByRole('button',{name:`Опустить упражнение ${n} в черновике`,exact:true})
  const requests:unknown[]=[]
  await page.route('**/api/activity/routines',async route=>{
    if(route.request().method()==='POST') requests.push(route.request().postDataJSON())
    await route.continue()
  })
  await form.getByLabel('Название комплекса').fill(copy)
  await expect(up(1)).toBeDisabled()
  await expect(down(3)).toBeDisabled()
  await up(3).press('Enter')
  await expect(up(2)).toBeFocused()
  await expect(plans.nth(1)).toHaveValue('5')
  await up(2).press('Enter')
  await expect(down(1)).toBeFocused()
  await down(1).press('Enter')
  await expect(down(2)).toBeFocused()
  await up(2).click()
  for (const [i,value] of ['5','2','7'].entries()) await expect(plans.nth(i)).toHaveValue(value)
  expect(requests).toEqual([])
  expect(await read('/api/activity/routines')).toEqual(oldRoutines)
  await form.getByRole('button',{name:'Сохранить комплекс',exact:true}).click()
  await expect(section.getByText(copy,{exact:true})).toBeVisible()
  const reordered=[initial[2],initial[0],initial[1]]
  expect(requests).toEqual([{operation_id:expect.any(String),name:copy,items:reordered}])
  const rows=await read('/api/activity/routines') as Array<{id:string;name:string;items:unknown[]}>
  expect(rows.find(row=>row.id===routine)?.items).toEqual(initial)
  const created=rows.filter(row=>row.name===copy)
  expect(created).toHaveLength(1)
  expect(created[0].items).toEqual(reordered)
  expect(await read(completionPath)).toEqual(oldCompletion)
  expect(await read(`/api/activity/routines/${created[0].id}/completion?day=${day}`)).toMatchObject({completion:null})
  await expect(date).toHaveValue(day)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
