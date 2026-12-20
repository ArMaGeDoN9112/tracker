import {expect, test} from '@playwright/test'

test('saves a mixed routine without a plan or completion after clearing an invalid value', async ({page}) => {
  await page.setViewportSize({width:320,height:780})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const day='2011-06-12', tag=crypto.randomUUID().slice(0,8), title=`Без плана ${tag}`
  const date=page.getByLabel('День по Москве:')
  await date.fill(day)
  const headers={Origin:'https://localhost:5173','X-CSRF-Token':
    (await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const createExercise=async (kind:'check'|'time'|'repetitions')=>{
    const response=await page.request.post('/api/activity/exercises',{headers,data:{
      operation_id:crypto.randomUUID(),name:`${kind} ${tag}`,kind}})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const check=await createExercise('check'), time=await createExercise('time'), reps=await createExercise('repetitions')
  await page.reload()
  await date.fill(day)
  const section=page.getByRole('region',{name:'Комплексы упражнений'})
  await section.getByRole('button',{name:'Создать комплекс',exact:true}).click()
  const form=section.getByRole('form',{name:'Новый комплекс'})
  const hint='Плановые значения можно оставить пустыми и сохранить комплекс.'
  const hintText=form.getByText(hint,{exact:true})
  const picker=form.getByLabel('Упражнение из каталога')
  const add=form.getByRole('button',{name:'Добавить в комплекс',exact:true})
  const save=form.getByRole('button',{name:'Сохранить комплекс',exact:true})
  await expect(hintText).toHaveCount(0)
  await form.getByLabel('Название комплекса').fill(title)
  const rows=form.getByRole('list',{name:'Состав нового комплекса',exact:true}).getByRole('listitem')
  const writes:string[]=[]
  await page.route('**/api/activity/routine**',async route=>{
    if(route.request().method()==='POST') writes.push(new URL(route.request().url()).pathname)
    await route.continue()
  })
  await picker.selectOption(check)
  await add.click()
  await expect(hintText).toHaveCount(0)
  await expect(rows.nth(0).getByText('Отметка без числа',{exact:true})).toBeVisible()
  await expect(rows.nth(0).locator('input')).toHaveCount(0)
  await picker.selectOption(time)
  await add.click()
  const input=form.getByLabel('План 2 (секунды, необязательно)',{exact:true})
  await expect(hintText).toBeVisible()
  await expect(input).toHaveAccessibleDescription(hint)
  await picker.selectOption(reps)
  await add.click()
  await expect(picker).toHaveValue('')
  const repetitions=rows.nth(2).getByRole('textbox',{name:'План 3 (повторения, необязательно)',exact:true})
  await expect(rows.nth(1).getByText('План 2 (секунды, необязательно)',{exact:true})).toBeVisible()
  await expect(rows.nth(2).getByText('План 3 (повторения, необязательно)',{exact:true})).toBeVisible()
  await input.fill('12')
  await repetitions.fill('12')
  await expect(input).toHaveValue('12')
  await expect(repetitions).toHaveValue('12')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  expect(writes).toEqual([])
  await repetitions.clear()
  await input.fill('15')
  await expect(hintText).toHaveCount(0)
  await input.fill('0')
  await save.click()
  await expect(input).toBeFocused()
  await expect(input).toHaveAccessibleDescription(/^Позиция 2:/)
  await expect(form.getByRole('alert')).toBeVisible()
  expect(writes).toEqual([])
  await input.clear()
  await expect(form.getByRole('alert')).toHaveCount(0)
  await expect(hintText).toBeVisible()
  await expect(input).toHaveAccessibleDescription(hint)
  const [response]=await Promise.all([
    page.waitForResponse(response=>new URL(response.url()).pathname==='/api/activity/routines' &&
      response.request().method()==='POST'),
    save.click(),
  ])
  expect(response.ok()).toBe(true)
  expect(response.request().postDataJSON()).toEqual({operation_id:expect.any(String),name:title,
    items:[{exercise_id:check,planned_count:null},{exercise_id:time,planned_count:null},{exercise_id:reps,planned_count:null}]})
  await expect(section.getByText(title,{exact:true})).toBeVisible()
  await expect(form).toBeHidden()
  await expect(date).toHaveValue(day)
  expect(writes).toEqual(['/api/activity/routines'])
})
