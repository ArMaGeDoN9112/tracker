import { expect, test } from '@playwright/test'

test('keeps the catalogue fallback hint and sort accessible at doubled text on 320px', async ({page}) => {
  await page.setViewportSize({width:320,height:760})
  const author = 'Тестовый автор'
  const first = 'Сборник'
  const recent = 'Атлас'
  const books = [
    {id:'older',title:first},
    {id:'recent',title:recent},
  ].map(book=>({...book,author,status:'reading',total_pages:null,created_at:'2025-01-03T00:00:00Z',revision:1}))
  await page.route(url=>url.pathname==='/api/books',route=>route.request().method()==='GET'
    ? route.fulfill({json:books}) : route.continue())
  let statsReads=0
  await page.route(url=>url.pathname==='/api/reading/book-stats',async route=>{
    if (route.request().method()!=='GET') return route.continue()
    if (++statsReads===1) return route.fulfill({status:503,json:{}})
    return route.fulfill({json:[
      {book_id:'older',pages:5,last_read_day:'2025-01-05',reading_days:1},
      {book_id:'recent',pages:9,last_read_day:'2025-01-09',reading_days:1},
    ]})
  })
  await page.goto('/?section=books')
  await page.getByLabel('Логин',{exact:true}).fill('synthetic-owner')
  await page.getByLabel('Пароль',{exact:true}).fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const catalogue=page.getByRole('region',{name:'Мои книги',exact:true})
  const journal=page.getByRole('region',{name:'Записать чтение',exact:true})
  const sort=catalogue.getByLabel('Порядок книг',{exact:true})
  const picker=journal.getByLabel('Книга',{exact:true})
  const pages=journal.getByLabel('Прочитано страниц',{exact:true})
  const date=journal.getByLabel('День чтения по Москве',{exact:true})
  const titles=catalogue.getByRole('list',{name:'Список книг',exact:true}).locator('li > strong')
  const hint=catalogue.getByText('Пока показан порядок каталога без статистики чтения.',{exact:true})
  await expect(catalogue.getByRole('alert')).toHaveText('Не удалось загрузить статистику книг.')
  await expect(titles).toHaveText([first,recent])
  await date.fill('1940-06-11')
  await picker.selectOption('older')
  await pages.fill('17')
  const writes:string[]=[]
  page.on('request',req=>{
    const {pathname}=new URL(req.url())
    if (pathname.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(req.method())) writes.push(pathname)
  })

  await sort.selectOption('recent')
  await expect(hint).toBeVisible()
  const original=await hint.evaluate(element=>parseFloat(getComputedStyle(element).fontSize))
  await sort.selectOption('catalog')
  await expect(hint).toHaveCount(0)
  await page.evaluate(()=>{ document.documentElement.style.fontSize='200%' })
  await sort.press('ArrowDown')
  await expect(sort).toBeFocused()
  await expect(sort).toHaveValue('recent')
  await expect(sort.locator('option:checked')).toHaveText('Недавно читали')
  await expect(hint).toBeVisible()
  await expect(titles).toHaveText([first,recent])
  expect(await hint.evaluate(element=>parseFloat(getComputedStyle(element).fontSize))).toBeCloseTo(original*2)
  expect(await hint.evaluate(element=>{
    const range=document.createRange()
    range.selectNodeContents(element)
    const box=element.getBoundingClientRect()
    const width=document.documentElement.clientWidth
    const lines=[...range.getClientRects()].filter(rect=>rect.width>0)
    return new Set(lines.map(rect=>Math.round(rect.top))).size>=2
      && lines.every(rect=>rect.left>=Math.max(0,box.left)-1 && rect.right<=Math.min(width,box.right)+1
        && rect.top>=box.top-1 && rect.bottom<=box.bottom+1)
  })).toBe(true)
  expect(await sort.evaluate(element=>{
    const rect=element.getBoundingClientRect()
    return rect.left>=0 && rect.right<=document.documentElement.clientWidth+1 && rect.height>=44
  })).toBe(true)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true)
  await expect(picker).toHaveValue('older')
  await expect(pages).toHaveValue('17')
  await expect(date).toHaveValue('1940-06-11')

  await catalogue.getByRole('button',{name:'Повторить загрузку статистики',exact:true}).click()
  await expect(titles).toHaveText([recent,first])
  await expect(hint).toHaveCount(0)
  await expect(sort).toHaveValue('recent')
  await expect(picker).toHaveValue('older')
  await expect(pages).toHaveValue('17')
  await expect(date).toHaveValue('1940-06-11')
  expect(statsReads).toBe(2)
  expect(writes).toEqual([])
})
