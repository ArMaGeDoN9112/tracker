import {expect, test} from '@playwright/test'

test('explains why multiple records on a date count as one reading day', async ({page},info) => {
  await page.setViewportSize({width:320,height:780})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date=page.getByLabel('День по Москве:',{exact:true})
  await expect(date).toBeVisible()
  const headers={Origin:'https://localhost:5173','X-CSRF-Token':
    (await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const create=async (path:string,data:Record<string,unknown>)=>{
    const response=await page.request.post(`/api/${path}`,{headers,data:{
      operation_id:crypto.randomUUID(),...data}})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const book=await create('books',{title:`Чтение ${crypto.randomUUID()}`,author:'Тестовый автор',status:'reading'})
  const year=info.project.name==='phone'?'1993':'1992'
  const first=`${year}-08-02`, end=`${year}-08-20`
  for (const [day,pages] of [[first,3],[first,7],[end,5]] as const) {
    await create('reading',{book_id:book,day,pages})
  }
  await date.fill(end)
  const summary=page.getByRole('region',{name:'Сводка чтения',exact:true})
  const toggle=summary.getByRole('button',{name:'Сводка чтения',exact:true})
  const hint=summary.getByText('Несколько записей за одну дату считаются одним днём с чтением.',{exact:true})
  const writes:string[]=[]
  page.on('request',req=>{
    if(new URL(req.url()).pathname.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(req.method())) writes.push(req.method())
  })
  await expect(hint).toHaveCount(0)
  await toggle.click()
  for (const [period,count,pages] of [[7,1,5],[30,2,15],[7,1,5]]) {
    await summary.getByRole('button',{name:`${period} дней`,exact:true}).click()
    await expect(summary.getByText(`Дни с чтением: ${count}`,{exact:true})).toBeVisible()
    await expect(summary.getByRole('status')).toHaveText(`Всего: ${pages} стр.`)
    await expect(hint).toBeVisible()
    expect(await hint.evaluate(node=>{
      const rect=node.getBoundingClientRect()
      return rect.left>=0 && rect.right<=innerWidth && node.scrollWidth<=node.clientWidth
    })).toBe(true)
    await expect(date).toHaveValue(end)
  }
  await toggle.click()
  await expect(hint).toHaveCount(0)
  expect(writes).toEqual([])
})
