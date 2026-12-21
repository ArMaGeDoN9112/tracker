import { expect, test } from '@playwright/test'

test('keeps verified reading totals available during a daily journal outage', async ({page,context}, info) => {
  const year = 1942 + info.repeatEachIndex
  const month = info.project.name === 'phone' ? '03' : '06'
  const day = `${year}-${month}-08`
  const earlier = `${year}-${month}-06`
  const title = `Чтение ${crypto.randomUUID().slice(0,8)}`
  const author = 'Тестовый автор'

  await page.goto('/?section=habits')
  await page.getByLabel('Логин',{exact:true}).fill('synthetic-owner')
  await page.getByLabel('Пароль',{exact:true}).fill('😀'.repeat(600))
  await page.getByRole('button',{name:'Войти',exact:true}).click()
  const date = page.getByLabel('День по Москве:',{exact:true})
  await expect(date).toBeVisible()
  const csrf = await page.request.get('/api/auth/csrf')
  expect(csrf.ok()).toBe(true)
  const headers = {Origin:'https://localhost:5173','X-CSRF-Token':(await csrf.json()).csrf_token}
  const book = await page.request.post('/api/books',{headers,data:{
    operation_id:crypto.randomUUID(),title,author,status:'reading',
  }})
  expect(book.ok()).toBe(true)
  const bookId = (await book.json()).result_id as string
  for (const [recordDay,pages] of [[earlier,19],[day,7]] as const) {
    const saved = await page.request.post('/api/reading',{headers,data:{
      operation_id:crypto.randomUUID(),book_id:bookId,day:recordDay,pages,
    }})
    expect(saved.ok()).toBe(true)
  }

  const journalPage = await context.newPage()
  const writes:string[] = []
  const dailyStatuses = {habits:[] as number[],books:[] as number[]}
  const summaryReads:string[] = []
  let unavailable = true
  const dailyUrl = (url:URL) => url.pathname==='/api/reading' && url.searchParams.get('day')===day
  for (const [screen,key] of [[page,'habits'],[journalPage,'books']] as const) {
    screen.on('request',req=>{
      const url = new URL(req.url())
      if (url.pathname.startsWith('/api/') && !['GET','HEAD','OPTIONS'].includes(req.method())) {
        writes.push(`${req.method()} ${url.pathname}`)
      }
      if (url.pathname==='/api/reading/summary') summaryReads.push(url.search)
    })
    await screen.route(dailyUrl,async route=>{
      if (route.request().method()!=='GET') return route.continue()
      if (unavailable) {
        dailyStatuses[key].push(503)
        return route.fulfill({status:503,json:{}})
      }
      const response = await route.fetch()
      dailyStatuses[key].push(response.status())
      return route.fulfill({response})
    })
  }

  await date.fill(day)
  const habit = page.getByRole('region',{name:'Чтение',exact:true})
  const summary = habit.getByRole('region',{name:'Сводка чтения',exact:true})
  const summaryTotal = summary.getByText(/^Всего:/)
  const expectSummary = async () => {
    await expect(summaryTotal).toHaveText('Всего: 26 стр.')
    await expect(summary.getByRole('alert')).toHaveCount(0)
    await expect(summary.getByRole('list',{name:'Страницы по книгам за период'}))
      .toHaveText(`${title} · ${author}: 26 стр.`)
  }
  await expect(habit.getByRole('alert')).toHaveText('Не удалось загрузить итог чтения.')
  await summary.getByRole('button',{name:'Сводка чтения',exact:true}).click()
  await expect(summaryTotal).toHaveText('Всего: 26 стр.')
  await summary.getByRole('button',{name:'Итоги по книгам',exact:true}).click()
  await expectSummary()

  await journalPage.goto('/?section=books')
  const journal = journalPage.getByRole('region',{name:'Записать чтение',exact:true})
  const journalDate = journal.getByLabel('День чтения по Москве',{exact:true})
  await journalDate.fill(day)
  await expect(journal.getByRole('alert')).toHaveText('Не удалось загрузить записи чтения.')
  await expect(journal.getByText(/^За день:/)).toHaveCount(0)
  await expectSummary()

  const weekQuery = `?days=7&end=${day}`
  expect(summaryReads).toEqual([weekQuery])
  unavailable = false
  await journal.getByRole('button',{name:'Повторить загрузку чтения',exact:true}).click()
  await expect(journal.getByRole('alert')).toHaveCount(0)
  await expect(journal.getByText('За день: 7 стр.',{exact:true})).toBeVisible()
  await expect(journal.getByRole('list',{name:'Страницы по книгам',exact:true}))
    .toHaveText(`${title} · ${author}: 7 стр.`)
  await habit.getByRole('button',{name:'Повторить загрузку итога чтения',exact:true}).click()
  await expect(habit.getByText('Выполнено · 7 стр.',{exact:true})).toBeVisible()
  await expectSummary()
  await expect(date).toHaveValue(day)
  await expect(journalDate).toHaveValue(day)
  expect(dailyStatuses).toEqual({habits:[503,200],books:[503,200]})
  // Retrying the daily total in Habits also refreshes the same open week.
  expect(summaryReads).toEqual([weekQuery,weekQuery])
  expect(writes).toEqual([])
})
