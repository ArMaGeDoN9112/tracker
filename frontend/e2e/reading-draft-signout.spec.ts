import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('clears only the unsaved reading draft after explicit sign-out and sign-in', async ({page},info) => {
  const signIn=async()=>{
    await page.getByLabel('Логин',{exact:true}).fill('synthetic-owner')
    await page.getByLabel('Пароль',{exact:true}).fill('😀'.repeat(600))
    await page.getByRole('button',{name:'Войти',exact:true}).click()
  }
  await page.goto('/?section=books')
  await signIn()
  const journal=page.getByRole('region',{name:'Записать чтение',exact:true})
  await expect(journal).toBeVisible()
  const headers={Origin:'https://localhost:5173',
    'X-CSRF-Token':(await (await page.request.get('/api/auth/csrf')).json()).csrf_token}
  const createBook=async(title:string)=>{
    const response=await page.request.post('/api/books',{headers,data:{
      operation_id:randomUUID(),title:`${title} ${randomUUID().slice(0,8)}`,author:'Тестовый автор',status:'reading',
    }})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const savedBook=await createBook('Прочитанные страницы')
  const draftBook=await createBook('Черновик страниц')
  const day=info.project.name==='phone'?'1986-04-04':'1985-04-04'
  const saved=await page.request.post('/api/reading',{headers,data:{
    operation_id:randomUUID(),book_id:savedBook,day,pages:7,
  }})
  expect(saved.ok()).toBe(true)

  await page.reload()
  const date=journal.getByLabel('День чтения по Москве',{exact:true})
  const picker=journal.getByLabel('Книга',{exact:true})
  const pages=journal.getByLabel('Прочитано страниц',{exact:true})
  const total=journal.getByText('За день: 7 стр.',{exact:true})
  await date.fill(day)
  await expect(total).toBeVisible()
  const writes:string[]=[]
  page.on('request',req=>{
    const path=new URL(req.url()).pathname
    if (/^\/api\/reading(?:\/|$)/.test(path) && !['GET','HEAD','OPTIONS'].includes(req.method())) writes.push(path)
  })
  await picker.selectOption(draftBook)
  await pages.fill('29')
  await expect(picker).toHaveValue(draftBook)
  await expect(pages).toHaveValue('29')
  await expect(total).toBeVisible()
  await page.getByRole('button',{name:'Выйти',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Вход в дневник',exact:true})).toBeVisible()
  await expect(journal).toHaveCount(0)

  // Reuse the same tab without a reload between signing out and signing in.
  await signIn()
  await page.getByRole('link',{name:'Книги',exact:true}).click()
  await expect(journal).toBeVisible()
  await expect(picker).toHaveValue('')
  await expect(pages).toHaveValue('')
  await date.fill(day)
  await expect(total).toBeVisible()
  await expect(picker.locator(`option[value="${draftBook}"]`)).toHaveCount(1)
  await expect(picker).toHaveValue('')
  await expect(pages).toHaveValue('')
  expect(writes).toEqual([])
})
