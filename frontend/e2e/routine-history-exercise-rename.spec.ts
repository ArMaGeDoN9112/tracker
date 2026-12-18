import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps saved exercise names and plans on both sides of a catalog rename', async ({page}) => {
  await page.setViewportSize({width:320,height:720})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date=page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  const headers={Origin:'https://localhost:5173',
    'X-CSRF-Token':(await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const suffix=randomUUID().slice(0,8)
  const name=`Комплекс ${suffix}`
  const oldName=`Стойка ${suffix}`
  const newName=`Планка ${suffix}`
  const otherName=`Разминка ${suffix}`
  const makeExercise=async (name:string,kind:'time'|'check')=>{
    const response=await page.request.post('/api/activity/exercises',{headers,data:{
      operation_id:randomUUID(),name,kind,
    }})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const timed=await makeExercise(oldName,'time')
  const other=await makeExercise(otherName,'check')
  const routine=await page.request.post('/api/activity/routines',{headers,data:{
    operation_id:randomUUID(),name,items:[
      {exercise_id:timed,planned_count:30},
      {exercise_id:other,planned_count:null},
      {exercise_id:timed,planned_count:12},
    ],
  }})
  expect(routine.ok()).toBe(true)

  await page.reload()
  const before='1996-05-04'
  const after='1996-05-05'
  const card=page.getByRole('list',{name:'Сохранённые комплексы',exact:true}).locator(':scope > li > details')
    .filter({has:page.getByText(name,{exact:true})})
  const mark=card.getByRole('button',{name:'Отметить выполнение комплекса',exact:true})
  const marked=card.getByText('Комплекс выполнен',{exact:true})
  await date.fill(before)
  await card.locator(':scope > summary').press('Enter')
  await mark.click()
  await expect(marked).toBeVisible()

  const catalog=page.getByRole('region',{name:'Каталог упражнений',exact:true})
  await catalog.getByRole('button',{name:`Переименовать: ${oldName}`,exact:true}).click()
  await catalog.getByLabel('Новое название').fill(newName)
  await catalog.getByRole('button',{name:'Сохранить название',exact:true}).click()
  await expect(catalog.getByRole('button',{name:`Переименовать: ${newName}`,exact:true})).toBeVisible()
  const current=card.getByRole('list',{name:'Текущий состав комплекса',exact:true})
  await expect(current.getByRole('listitem')).toHaveText([`${newName} · 30 сек`,otherName,`${newName} · 12 сек`])
  await expect(date).toHaveValue(before)
  await date.fill(after)
  await mark.click()
  await expect(marked).toBeVisible()

  // Reopen from persisted data, then compare the same positions across both dates.
  await page.reload()
  await date.fill(after)
  await card.locator(':scope > summary').press('Enter')
  await expect(marked).toBeVisible()
  const writes:string[]=[]
  page.on('request',req=>{
    const path=new URL(req.url()).pathname
    if (path.startsWith('/api/activity/') && !['GET','HEAD','OPTIONS'].includes(req.method())) writes.push(path)
  })
  await card.getByText('История выполнений',{exact:true}).press('Enter')
  const history=card.getByRole('group',{name:'История выполнений',exact:true})
  const rows=history.getByRole('list',{name:'Недавние выполнения',exact:true})
  await expect(rows.locator('time')).toHaveText(['05.05.1996','04.05.1996'])
  for (const [label,exercise] of [['05.05.1996',newName],['04.05.1996',oldName]]) {
    const row=rows.locator('details').filter({has:page.locator('time').getByText(label,{exact:true})})
    await row.locator(':scope > summary').press('Enter')
    await expect(row.getByRole('list',{name:'Состав на момент выполнения',exact:true}).getByRole('listitem'))
      .toHaveText([`${exercise} · Плановое время: 30 сек`,`${otherName} · Отметка`,`${exercise} · Плановое время: 12 сек`])
  }
  await expect(date).toHaveValue(after)
  await expect(current.getByRole('listitem')).toHaveText([`${newName} · 30 сек`,otherName,`${newName} · 12 сек`])
  expect(writes).toEqual([])
})
