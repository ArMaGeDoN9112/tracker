import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps the longest book status and count readable with doubled text at 320px', async ({page}) => {
  await page.setViewportSize({width:320,height:760})
  await page.goto('/?section=books')
  await page.getByLabel('Логин',{exact:true}).fill('synthetic-owner')
  await page.getByLabel('Пароль',{exact:true}).fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const catalogue=page.getByRole('region',{name:'Мои книги',exact:true})
  await expect(catalogue).toBeVisible()
  const headers={Origin:'https://localhost:5173',
    'X-CSRF-Token':(await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const marker=randomUUID().slice(0,8)
  const wanted=`Книга ${marker}`
  const reading=`Сборник ${marker}`
  const author='Тестовый автор'
  for (const [title,status] of [[wanted,'want_to_read'],[reading,'reading']]) {
    const saved=await page.request.post('/api/books',{headers,data:{operation_id:randomUUID(),title,author,status}})
    expect(saved.ok()).toBe(true)
  }

  await page.reload()
  const search=catalogue.getByRole('searchbox',{name:'Поиск по названию или автору',exact:true})
  const filter=catalogue.getByRole('combobox',{name:'Фильтр по статусу',exact:true})
  const filterStatus=catalogue.getByRole('status').getByText('Статус фильтра: Хочу прочитать',{exact:true})
  const count=catalogue.getByRole('status').getByText(/^Показано книг:/)
  const cards=catalogue.getByRole('list',{name:'Список книг',exact:true})
  const journal=page.getByRole('region',{name:'Записать чтение',exact:true})
  const picker=journal.getByLabel('Книга',{exact:true})
  const pages=journal.getByLabel('Прочитано страниц',{exact:true})
  await search.fill(marker)
  await expect(count).toHaveText(/^Показано книг: 2 из /)
  await picker.selectOption({label:`${reading} · ${author}`})
  const chosen=await picker.inputValue()
  await pages.fill('17')
  const original=await filter.evaluate(element=>parseFloat(getComputedStyle(element).fontSize))
  await page.evaluate(()=>{ document.documentElement.style.fontSize='200%' })
  expect(await filter.evaluate(element=>parseFloat(getComputedStyle(element).fontSize))).toBeCloseTo(original*2)
  const writes:string[]=[]
  page.on('request',req=>{
    const path=new URL(req.url()).pathname
    if (path.startsWith('/api/') && !['GET','HEAD','OPTIONS'].includes(req.method())) writes.push(path)
  })

  await expect(filter).toHaveValue('all')
  await filter.press('ArrowDown')
  await expect(filter).toBeFocused()
  await expect(filter).toHaveValue('want_to_read')
  await expect(filter.locator('option:checked')).toHaveText('Хочу прочитать')
  await expect(cards.locator('strong')).toHaveText([wanted])
  await expect(count).toHaveText(/^Показано книг: 1 из /)
  await expect(filterStatus).toBeVisible()
  expect(await filter.evaluate(element=>{
    const rect=element.getBoundingClientRect()
    return rect.left>=0 && rect.right<=document.documentElement.clientWidth+1 && rect.height>=44
  })).toBe(true)
  for (const text of [filterStatus,count]) {
    expect(await text.evaluate(element=>{
      const range=document.createRange()
      range.selectNodeContents(element)
      const box=element.getBoundingClientRect()
      const rects=[...range.getClientRects()].filter(rect=>rect.width>0)
      return rects.length>0&&rects.every(rect=>rect.left>=Math.max(0,box.left)-1
        &&rect.right<=Math.min(box.right,document.documentElement.clientWidth)+1
        &&rect.top>=box.top-1&&rect.bottom<=box.bottom+1)
    })).toBe(true)
  }
  await filter.press('ArrowDown')
  await expect(filter).toHaveValue('reading')
  await expect(catalogue.getByRole('status').getByText('Статус фильтра: Читаю',{exact:true})).toBeVisible()
  await expect(filterStatus).toHaveCount(0)
  await expect(cards.locator('strong')).toHaveText([reading])
  await expect(count).toHaveText(/^Показано книг: 1 из /)
  await catalogue.getByRole('button',{name:'Сбросить фильтр по статусу',exact:true}).press('Enter')
  await expect(filter).toBeFocused()
  await expect(filter).toHaveValue('all')
  await expect(catalogue.getByRole('status').getByText(/^Статус фильтра:/)).toHaveCount(0)
  await expect(count).toHaveText(/^Показано книг: 2 из /)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true)
  await expect(search).toHaveValue(marker)
  await expect(picker).toHaveValue(chosen)
  await expect(pages).toHaveValue('17')
  expect(writes).toEqual([])
})
