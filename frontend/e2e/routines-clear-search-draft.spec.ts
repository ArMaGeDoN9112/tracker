import {expect, test} from '@playwright/test'

test('clears saved routine search without changing a new routine draft', async ({page}, info) => {
  if (info.project.name==='phone') await page.setViewportSize({width:320,height:740})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date=page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  const token=(await (await page.request.get('/api/auth/csrf')).json()).csrf_token
  const headers={Origin:'https://localhost:5173','X-CSRF-Token':token}
  const tag=crypto.randomUUID().slice(0,8)
  const create=async (path:string, data:object) => {
    const result=await page.request.post(path,{headers,data:{operation_id:crypto.randomUUID(),...data}})
    expect(result.ok()).toBe(true)
    return (await result.json()).result_id as string
  }
  const step=`Шаг ${tag}`, pause=`Пауза ${tag}`
  const a=await create('/api/activity/exercises',{name:step,kind:'repetitions'})
  const b=await create('/api/activity/exercises',{name:pause,kind:'time'})
  const source=`Источник ${tag}`, neighbor=`Соседний ${tag}`
  await create('/api/activity/routines',{name:source,items:[
    {exercise_id:a,planned_count:4},{exercise_id:b,planned_count:13},
  ]})
  await create('/api/activity/routines',{name:neighbor,items:[{exercise_id:a,planned_count:2}]})
  const read=async () => {
    const result=await page.request.get('/api/activity/routines')
    expect(result.ok()).toBe(true)
    return result.json()
  }
  const before=await read()
  await page.reload()
  const day='1972-06-11'
  await date.fill(day)
  const section=page.getByRole('region',{name:'Комплексы упражнений'})
  const list=section.getByRole('list',{name:'Сохранённые комплексы',exact:true})
  const visibleRows=list.locator(':scope > li:not([hidden])')
  const search=section.getByRole('searchbox',{name:'Поиск комплексов по названию'})
  await expect(visibleRows).toHaveCount(before.length)
  const writes:string[]=[]
  page.on('request',req=>{
    if(new URL(req.url()).pathname.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(req.method())) writes.push(req.method())
  })
  await list.getByText(source,{exact:true}).click()
  await section.getByRole('button',{name:'Скопировать состав в новый комплекс',exact:true}).click()
  const form=section.getByRole('form',{name:'Новый комплекс'})
  const title=form.getByLabel('Название комплекса')
  const rows=form.getByRole('list',{name:'Состав нового комплекса'}).getByRole('listitem')
  await title.fill(`Новый ${tag}`)
  await rows.nth(1).locator('input').fill('23')
  const expectDraft=async () => {
    await expect(title).toHaveValue(`Новый ${tag}`)
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toContainText(step)
    await expect(rows.nth(0).locator('input')).toHaveValue('4')
    await expect(rows.nth(1)).toContainText(pause)
    await expect(rows.nth(1).locator('input')).toHaveValue('23')
    await expect(date).toHaveValue(day)
  }
  await search.fill(neighbor)
  await expect(visibleRows).toHaveCount(1)
  await expect(list.getByText(source,{exact:true})).toBeHidden()
  await expect(list.getByText(neighbor,{exact:true})).toBeVisible()
  await expectDraft()
  const clear=section.getByRole('button',{name:'Очистить поиск комплексов',exact:true})
  await expect(clear).not.toHaveAttribute('aria-describedby')
  await search.fill(`Нет совпадения ${tag}`)
  const empty=section.getByText('Комплексы не найдены.',{exact:true})
  await expect(empty).toBeVisible()
  await expect(list).toBeHidden()
  await expect(clear).toHaveAccessibleDescription('Комплексы не найдены.')
  expect(await clear.evaluate(button=>button.previousElementSibling?.textContent?.includes('Комплексы не найдены.'))).toBe(true)
  await expectDraft()
  if (info.project.name==='phone') await clear.click()
  else {
    await search.press('Tab')
    await expect(clear).toBeFocused()
    await page.keyboard.press('Enter')
  }
  await expect(empty).toHaveCount(0)
  await expect(clear).toHaveCount(0)
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(visibleRows).toHaveCount(before.length)
  await expect(list.getByText(source,{exact:true})).toBeVisible()
  await expect(list.getByText(neighbor,{exact:true})).toBeVisible()
  await expectDraft()
  expect(await read()).toEqual(before)
  expect(writes).toEqual([])
})
