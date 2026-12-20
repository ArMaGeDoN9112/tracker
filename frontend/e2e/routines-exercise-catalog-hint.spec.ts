import { expect, test } from '@playwright/test'

test('catalogue search explains that a visible saved routine stays unchanged', async ({page}, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({width:320,height:740})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date = page.getByLabel('День по Москве:')
  await expect(date).toBeVisible()
  const token = (await (await page.request.get('/api/auth/csrf')).json()).csrf_token
  const headers = {Origin:'https://localhost:5173','X-CSRF-Token':token}
  const create = async (path:string, data:object) => {
    const response = await page.request.post(path,{headers,data:{operation_id:crypto.randomUUID(),...data}})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const tag = crypto.randomUUID().slice(0,8)
  const step = `Шаг ${tag}`, pause = `Пауза ${tag}`, name = `Комплекс ${tag}`
  const a = await create('/api/activity/exercises',{name:step,kind:'repetitions'})
  const b = await create('/api/activity/exercises',{name:pause,kind:'time'})
  await create('/api/activity/routines',{name,items:[
    {exercise_id:a,planned_count:4},{exercise_id:b,planned_count:13},
  ]})
  const read = async () => {
    const r = await page.request.get('/api/activity/routines')
    expect(r.ok()).toBe(true)
    return r.json()
  }
  const before = await read()
  await page.reload()
  const day = '1972-06-11'
  await date.fill(day)
  const catalog = page.getByRole('region',{name:'Каталог упражнений',exact:true})
  const search = catalog.getByRole('searchbox',{name:'Поиск упражнений по названию'})
  const hint = catalog.getByText('Поиск в каталоге не меняет состав сохранённого комплекса.',{exact:true})
  const routines = page.getByRole('region',{name:'Комплексы упражнений'})
  const summary = routines.getByText(name,{exact:true})
  const composition = routines.getByRole('list',{name:'Текущий состав комплекса',exact:true})
  const writes:string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') &&
        !['GET','HEAD','OPTIONS'].includes(request.method())) writes.push(request.method())
  })
  await search.fill(step)
  await expect(hint).toHaveCount(0)
  await summary.click()
  await expect(hint).toBeVisible()
  await expect(composition.locator('li')).toHaveText([new RegExp(step+'.*4'),new RegExp(pause+'.*13')])
  const contents = await composition.locator('li').allTextContents()
  await search.fill(`Нет совпадения ${tag}`)
  await expect(catalog.getByText('Упражнения не найдены.',{exact:true})).toBeVisible()
  await expect(hint).toBeVisible()
  await expect(composition.locator('li')).toHaveText(contents)
  const routineSearch = routines.getByRole('searchbox',{name:'Поиск комплексов по названию'})
  await routineSearch.fill(`Нет комплекса ${tag}`)
  await expect(hint).toHaveCount(0)
  await routineSearch.fill('')
  await expect(hint).toBeVisible()
  await expect(composition.locator('li')).toHaveText(contents)
  await catalog.getByRole('button',{name:'Очистить поиск упражнений',exact:true}).click()
  await expect(search).toBeFocused()
  await expect(hint).toHaveCount(0)
  await expect(composition.locator('li')).toHaveText(contents)
  await search.fill(step)
  await expect(hint).toBeVisible()
  await summary.click()
  await expect(hint).toHaveCount(0)
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([])
  expect(await read()).toEqual(before)
})
