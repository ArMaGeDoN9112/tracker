import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('opens the direct books link after login without restoring the previous reading draft', async ({page}, info) => {
  const phone=info.project.name==='phone'
  if (phone) await page.setViewportSize({width:320,height:740})
  const signIn=async()=>{
    await page.getByLabel('Логин',{exact:true}).fill('synthetic-owner')
    await page.getByLabel('Пароль',{exact:true}).fill('😀'.repeat(600))
    await page.getByRole('button',{name:'Войти',exact:true}).click()
  }
  await page.goto('/?section=books')
  await signIn()
  const catalogue=page.getByRole('region',{name:'Мои книги',exact:true})
  const journal=page.getByRole('region',{name:'Записать чтение',exact:true})
  await expect(journal).toBeVisible()
  const token=(await (await page.request.get('/api/auth/csrf')).json()).csrf_token
  const headers={Origin:'https://localhost:5173','X-CSRF-Token':token}
  const name=`Прочитанное ${randomUUID().slice(0,8)}`
  const draftName=`Черновик ${randomUUID().slice(0,8)}`
  const author='Тестовый автор'
  const createBook=async(title:string)=>{
    const response=await page.request.post('/api/books',{headers,data:{
      operation_id:randomUUID(),title,author,status:'reading',
    }})
    expect(response.ok()).toBe(true)
    return (await response.json()).result_id as string
  }
  const savedBook=await createBook(name)
  const draftBook=await createBook(draftName)
  // Keep the saved entry outside other reading tests' summary windows in the shared test database.
  const day=phone?'1914-10-19':'1913-10-17'
  const saved=await page.request.post('/api/reading',{headers,data:{
    operation_id:randomUUID(),book_id:savedBook,day,pages:7,
  }})
  expect(saved.ok()).toBe(true)
  const readDay=async()=>{
    const result=await page.request.get(`/api/reading?day=${day}`)
    expect(result.ok()).toBe(true)
    return result.json()
  }
  const before=await readDay()
  await page.reload()
  const date=journal.getByLabel('День чтения по Москве',{exact:true})
  const picker=journal.getByLabel('Книга',{exact:true})
  const pages=journal.getByLabel('Прочитано страниц',{exact:true})
  const savedRow=journal.getByRole('list',{name:'Страницы по книгам'})
    .getByText(`${name} · ${author}: 7 стр.`,{exact:true})
  await date.fill(day)
  await expect(savedRow).toBeVisible()
  const writes:string[]=[]
  page.on('request',req=>{
    const path=new URL(req.url()).pathname
    if (/^\/api\/(books|reading)(\/|$)/.test(path)&&!['GET','HEAD','OPTIONS'].includes(req.method())) writes.push(path)
  })
  await picker.selectOption(draftBook)
  await pages.fill('29')
  await expect(picker).toHaveValue(draftBook)
  await expect(pages).toHaveValue('29')
  await page.getByRole('button',{name:'Выйти',exact:true}).click()
  const login=page.getByRole('heading',{name:'Вход в дневник',exact:true})
  await expect(login).toBeVisible()
  // Open the bookmarked destination while signed out, rather than via the app's navigation after login.
  await page.goto('/?section=calendar')
  await expect(login).toBeVisible()
  await page.goto('/?section=books')
  await expect(login).toBeVisible()
  await expect(catalogue).toHaveCount(0)
  await expect(journal).toHaveCount(0)

  await signIn()
  await expect(page).toHaveURL(/\?section=books$/)
  await expect(catalogue.getByText(name,{exact:true})).toBeVisible()
  await expect(catalogue.getByText(draftName,{exact:true})).toBeVisible()
  await expect(picker.locator(`option[value="${draftBook}"]`)).toHaveCount(1)
  await expect(picker).toHaveValue('')
  await expect(pages).toHaveValue('')
  await date.fill(day)
  await expect(savedRow).toBeVisible()
  await expect(picker).toHaveValue('')
  await expect(pages).toHaveValue('')
  expect(await readDay()).toEqual(before)
  expect(writes).toEqual([])
})
