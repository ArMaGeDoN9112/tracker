import {expect, test} from '@playwright/test'

test('focuses the invalid occurrence in a draft with repeated exercises', async ({page}) => {
  await page.setViewportSize({width:320,height:780})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date=page.getByLabel('День по Москве:')
  const day='2011-06-11', tag=crypto.randomUUID().slice(0,8), title=`Проверка плана ${tag}`
  await date.fill(day)
  const headers={Origin:'https://localhost:5173','X-CSRF-Token':
    (await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const response=await page.request.post('/api/activity/exercises',{headers,data:{
    operation_id:crypto.randomUUID(),name:`Шаг ${tag}`,kind:'repetitions'}})
  expect(response.ok()).toBe(true)
  const exercise_id=(await response.json()).result_id as string
  await page.reload()
  await date.fill(day)
  const section=page.getByRole('region',{name:'Комплексы упражнений'})
  await section.getByRole('button',{name:'Создать комплекс',exact:true}).click()
  const form=section.getByRole('form',{name:'Новый комплекс'})
  const name=form.getByLabel('Название комплекса')
  const picker=form.getByLabel('Упражнение из каталога')
  const add=form.getByRole('button',{name:'Добавить в комплекс',exact:true})
  const writes:unknown[]=[]
  await page.route('**/api/activity/routines',async route=>{
    if(route.request().method()==='POST') writes.push(route.request().postDataJSON())
    await route.continue()
  })
  await name.fill(title)
  for(let n=0;n<2;n++){
    await picker.selectOption(exercise_id)
    await add.click()
  }
  const first=form.getByLabel(/^План 1 /), second=form.getByLabel(/^План 2 /)
  await first.fill('12')
  await second.fill('0')
  await name.press('Enter')
  await expect(second).toBeFocused()
  await expect(second).toBeInViewport()
  await expect(second).toHaveAttribute('aria-invalid','true')
  await expect(second).toHaveAccessibleDescription(/^Позиция 2:/)
  await expect(first).not.toHaveAttribute('aria-invalid','true')
  expect(writes).toEqual([])
  await form.getByRole('button',{name:'Поднять упражнение 2 в черновике'}).click()
  await expect(first).toHaveAccessibleDescription(/^Позиция 1:/)
  await name.press('Enter')
  await expect(first).toBeFocused()
  await first.fill('21')
  await expect(form.getByRole('alert')).toHaveCount(0)
  await expect(second).toHaveValue('12')
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await form.getByRole('button',{name:'Сохранить комплекс',exact:true}).click()
  await expect(section.getByText(title,{exact:true})).toBeVisible()
  expect(writes).toEqual([{operation_id:expect.any(String),name:title,
    items:[{exercise_id,planned_count:21},{exercise_id,planned_count:12}]}])
})
