import {expect, test} from '@playwright/test'

test('confirms the author of the selected same-name book without changing its draft',async({page},info)=>{
  await page.setViewportSize({width:320,height:780})
  await page.goto('/?section=books')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const journal=page.getByRole('region',{name:'Записать чтение',exact:true})
  const date=journal.getByLabel('День чтения по Москве',{exact:true})
  await expect(date).toBeVisible()
  const headers={Origin:'https://localhost:5173','X-CSRF-Token':
    (await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const base=`Одинаковое название ${crypto.randomUUID().slice(0,8)}`
  const north='Север'+ 'Я'.repeat(100), south='Южный автор'
  const makeBook=async(title:string,author:string)=>{
    const response=await page.request.post('/api/books',{headers,data:{
      operation_id:crypto.randomUUID(),title,author,status:'reading'}})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const first=await makeBook(base,north), second=await makeBook(base.toUpperCase(),south)
  const legacy=await makeBook(base,'Автор для тестовой карточки')
  const unique=await makeBook(`Другое название ${base}`,south)
  // Simulate older data with an empty author; new books still require an author.
  await page.route('**/api/books',async route=>{
    if(route.request().method()!=='GET') return route.continue()
    const response=await route.fetch()
    const json=await response.json()
    await route.fulfill({response,json:json.map((book:{id:string;author:string})=>
      book.id===legacy ? {...book,author:''} : book)})
  })
  await page.reload()
  const day=info.project.name==='phone'?'1976-11-11':'1976-11-10'
  await date.fill(day)
  const picker=journal.getByLabel('Книга',{exact:true})
  const pages=journal.getByLabel('Прочитано страниц',{exact:true})
  const search=journal.getByLabel('Поиск книги для записи по названию или автору',{exact:true})
  const hint=journal.locator('#reading-selected-author')
  const dateHint='Выбор книги не меняет дату журнала.'
  await expect(journal.getByText(dateHint, {exact:true})).toBeVisible()
  await pages.fill('12')
  const writes:unknown[]=[]
  await page.route('**/api/reading',async route=>{
    if(route.request().method()==='POST') writes.push(route.request().postDataJSON())
    await route.continue()
  })
  for (const [id,label] of [[first,`Автор выбранной книги: ${north}`],
    [second,`Автор выбранной книги: ${south}`],[legacy,'Автор выбранной книги не указан.']] as const) {
    await picker.selectOption(id)
    await expect(picker).toHaveValue(id)
    await expect(picker).toHaveAccessibleDescription(`${label} ${dateHint}`)
    await expect(hint).toHaveText(label)
    await expect(hint).toBeVisible()
    expect(await hint.evaluate(node=>node.scrollWidth<=node.clientWidth &&
      node.getBoundingClientRect().right<=innerWidth)).toBe(true)
    await expect(pages).toHaveValue('12')
    await expect(date).toHaveValue(day)
  }
  await picker.selectOption(unique)
  await expect(hint).toHaveCount(0)
  await expect(picker).toHaveAccessibleDescription(dateHint)
  await expect(date).toHaveValue(day)
  await picker.selectOption(second)
  await search.fill('Север')
  await expect(picker).toHaveValue(second)
  await expect(hint).toHaveText(`Автор выбранной книги: ${south}`)
  await expect(pages).toHaveValue('12')
  await expect(date).toHaveValue(day)
  expect(writes).toEqual([])
  await journal.getByRole('button',{name:'Записать страницы',exact:true}).click()
  await expect(journal.getByText('За день: 12 стр.',{exact:true})).toBeVisible()
  expect(writes).toEqual([{operation_id:expect.any(String),book_id:second,day,pages:12}])
})
