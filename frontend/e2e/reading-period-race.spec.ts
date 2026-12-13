import { expect, test } from '@playwright/test'

function gate() {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}

test('keeps the active reading period when the previous summary responds last in either direction', async ({page},info) => {
  if (info.project.name === 'phone') await page.setViewportSize({width:320,height:720})
  await page.goto('/?section=habits')
  await page.getByLabel('Логин',{exact:true}).fill('synthetic-owner')
  await page.getByLabel('Пароль',{exact:true}).fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const day = page.getByLabel('День по Москве:',{exact:true})
  const end = '1997-01-03'
  await day.fill(end)
  const rangeStarts = {7:'1996-12-28',30:'1996-12-05'} as const
  const responses = [
    {duration:7, total:11, wait:gate()},
    {duration:30,total:38,wait:null},
    {duration:30,total:44,wait:gate()},
    {duration:7,total:17,wait:null},
  ] as const
  const started = responses.map(()=>gate())
  const completed = responses.map(()=>gate())
  const replyOrder:number[]=[]
  const requestOrder:string[]=[]
  const writes:string[]=[]
  await page.route(/\/api\/reading\/summary\?/,async route=>{
    const url=new URL(route.request().url())
    const index=requestOrder.length
    requestOrder.push(url.search)
    const fixture=responses[index]
    if (!fixture) return route.abort()
    started[index].release()
    if (fixture.wait) await fixture.wait.promise
    await route.fulfill({json:{
      start:rangeStarts[fixture.duration], end, total_pages:fixture.total,
      done:1, not_done:0, no_record:fixture.duration - 1,
      days:[{day:end,status:'done',pages:fixture.total}],
    }})
    replyOrder.push(index)
    completed[index].release()
  })
  page.on('request',req=>{
    if (new URL(req.url()).pathname.startsWith('/api/') && !['GET','HEAD'].includes(req.method())) writes.push(req.method())
  })
  const panel=page.getByRole('region',{name:'Сводка чтения',exact:true})
  const toggle=panel.getByRole('button',{name:'Сводка чтения',exact:true})
  const loading=panel.getByText('Загружаем сводку чтения…',{exact:true})
  const range=panel.getByText(/Период по Москве:.*обе даты включены/)
  const period=(n:7|30)=>panel.getByRole('button',{name:`${n} дней`,exact:true})
  const total=(n:number)=>panel.getByText(`Всего: ${n} стр.`,{exact:true})
  async function assertCurrent(duration:7|30, amount:number, discarded:number) {
    await expect(period(duration)).toHaveAttribute('aria-pressed','true')
    await expect(range.locator('time[datetime]').first()).toHaveAttribute('datetime',rangeStarts[duration])
    await expect(range.locator('time[datetime]').last()).toHaveAttribute('datetime',end)
    await expect(total(amount)).toBeVisible()
    await expect(total(discarded)).toHaveCount(0)
    await expect(panel.getByRole('alert')).toHaveCount(0)
    await expect(day).toHaveValue(end)
  }
  async function finishLate(index:0|2) {
    responses[index].wait.release()
    await completed[index].promise
    // Allow a late response to reach rendering before checking the still-visible period.
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  }
  try {
    await toggle.click()
    await started[0].promise
    await expect(loading).toBeVisible()
    await period(30).click()
    await assertCurrent(30,38,11)
    await finishLate(0)
    await assertCurrent(30,38,11)

    await toggle.click()
    await toggle.click()
    await started[2].promise
    await expect(loading).toBeVisible()
    await expect(total(38)).toHaveCount(0)
    await period(7).click()
    await assertCurrent(7,17,44)
    await finishLate(2)
    await assertCurrent(7,17,44)
    expect(requestOrder).toEqual(responses.map(({duration})=>`?days=${duration}&end=${end}`))
    expect(replyOrder).toEqual([1,0,3,2])
    expect(writes).toEqual([])
  } finally {
    responses[0].wait.release()
    responses[2].wait.release()
  }
})
