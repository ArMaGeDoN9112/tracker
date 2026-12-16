import { randomUUID } from 'node:crypto'
import { expect, test, type Locator } from '@playwright/test'

test('keeps reading shortcut actions and keyboard focus visible at 320px with doubled text', async ({page},info) => {
  await page.setViewportSize({width:320,height:760})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин',{exact:true}).fill('synthetic-owner')
  await page.getByLabel('Пароль',{exact:true}).fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date=page.getByLabel('День по Москве:',{exact:true})
  await expect(date).toBeVisible()
  const year=info.project.name==='phone'?'1984':'1983'
  const empty=`${year}-02-06`
  const skipped=`${year}-02-07`
  const headers={Origin:'https://localhost:5173',
    'X-CSRF-Token':(await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const fixture=await page.request.post('/api/reading/skip',{headers,data:{
    operation_id:randomUUID(),day:skipped,skipped:true,expected_revision:0,
  }})
  expect(fixture.ok()).toBe(true)
  const card=page.getByRole('region',{name:'Чтение',exact:true})
  const link=card.getByRole('link',{name:'Открыть книги',exact:true})
  const summary=card.getByRole('button',{name:'Сводка чтения',exact:true})
  await date.fill(empty)
  await expect(card.getByRole('status')).toHaveText('Нет записи')
  const original=await link.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))
  await page.evaluate(()=>{ document.documentElement.style.fontSize='200%' })
  expect(await link.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(original*2)
  const writes:string[]=[]
  page.on('request',req=>{
    const path=new URL(req.url()).pathname
    if (path.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(req.method())) writes.push(path)
  })
  const readable=async(control:Locator)=>{
    await expect(control).toBeVisible()
    expect(await control.evaluate(el=>{
      const box=el.getBoundingClientRect()
      const range=document.createRange()
      range.selectNodeContents(el)
      const rects=[...range.getClientRects()].filter(rect=>rect.width>0)
      return box.left>=0 && box.right<=document.documentElement.clientWidth+1 && box.height>=44
        && rects.length>0 && rects.every(rect=>rect.left>=box.left-1&&rect.right<=box.right+1
          && rect.top>=box.top-1&&rect.bottom<=box.bottom+1)
    })).toBe(true)
  }
  for (const [day,status,name] of [[empty,'Нет записи','Не читал'],[skipped,'Не выполнено','Снять отметку чтения']]) {
    await date.fill(day)
    await expect(card.getByRole('status')).toHaveText(status)
    const action=card.getByRole('button',{name,exact:true})
    for (const control of [action,link,summary]) await readable(control)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true)
    await action.press('Tab')
    await expect(link).toBeFocused()
    expect(await link.evaluate(el=>{
      const style=getComputedStyle(el)
      const margin=parseFloat(style.outlineWidth)+parseFloat(style.outlineOffset)
      const rect=el.getBoundingClientRect()
      return el.matches(':focus-visible') && style.outlineStyle!=='none' && parseFloat(style.outlineWidth)>0
        && rect.left-margin>=0 && rect.right+margin<=document.documentElement.clientWidth+1
    })).toBe(true)
  }
  await page.keyboard.press('Enter')
  const journal=page.getByRole('region',{name:'Записать чтение',exact:true})
  await expect(journal).toBeVisible()
  await expect(journal.getByLabel('День чтения по Москве',{exact:true})).toHaveValue(skipped)
  await expect(journal.getByText('За этот день записей чтения нет.',{exact:true})).toBeVisible()
  expect(writes).toEqual([])
})
