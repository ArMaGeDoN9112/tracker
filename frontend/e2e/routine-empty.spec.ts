import { expect, test } from '@playwright/test'

test('opens the first routine form only after confirming the catalog is empty', async ({page},info) => {
  if (info.project.name === 'phone') await page.setViewportSize({width:320,height:720})
  let releaseInitial!: () => void
  const initial = new Promise<void>(resolve => { releaseInitial = resolve })
  let reads = 0
  await page.route('**/api/activity/routines',async route=>{
    if (route.request().method() !== 'GET') return route.continue()
    if (++reads === 1) {
      await initial
      return route.fulfill({status:503})
    }
    return route.fulfill({json:[]})
  })
  const exercise = {id:'synthetic-first-move',name:'Упражнение для первого комплекса',kind:'repetitions',revision:1}
  await page.route('**/api/activity/exercises',route=>route.fulfill({json:[exercise]}))
  const activate = async (target: ReturnType<typeof page.getByRole>) => {
    if (info.project.name === 'phone') await target.tap()
    else await target.press('Enter')
  }
  try {
    await page.goto('/?section=habits')
    await page.getByLabel('Логин').fill('synthetic-owner')
    await page.getByLabel('Пароль').fill('😀'.repeat(600))
    await page.getByRole('button',{name:'Войти',exact:true}).click()
    const date=page.getByLabel('День по Москве:')
    await date.fill('2005-05-05')
    const region=page.getByRole('region',{name:'Комплексы упражнений'})
    const form=region.getByRole('form',{name:'Новый комплекс'})
    const empty=region.getByText('Комплексов пока нет.',{exact:true})
    const jump=region.getByRole('button',{name:'К форме комплекса',exact:true})
    const clear=region.getByRole('button',{name:'Очистить поиск комплексов',exact:true})
    const writes:string[]=[]
    page.on('request',req=>{
      if (new URL(req.url()).pathname.startsWith('/api/') && !['GET','HEAD'].includes(req.method())) writes.push(req.method())
    })
    await expect(region.getByText('Загружаем комплексы…',{exact:true})).toBeVisible()
    await expect(jump).toHaveCount(0)
    await expect(clear).toHaveCount(0)
    await expect(empty).toHaveCount(0)
    releaseInitial()
    await expect(region.getByRole('alert')).toHaveText('Не удалось загрузить комплексы.')
    await expect(jump).toHaveCount(0)
    await expect(clear).toHaveCount(0)
    await expect(empty).toHaveCount(0)
    await region.getByRole('button',{name:'Повторить загрузку комплексов',exact:true}).click()
    await expect(empty).toBeVisible()
    await expect(jump).toBeVisible()
    await expect(clear).toHaveCount(0)
    await expect(form).toHaveCount(0)
    await activate(jump)
    const name=form.getByLabel('Название комплекса',{exact:true})
    await expect(name).toBeFocused()
    await expect(name).toBeInViewport()
    await name.fill('Первый комплекс')
    await form.getByLabel('Упражнение из каталога',{exact:true}).selectOption(exercise.id)
    await form.getByRole('button',{name:'Добавить в комплекс',exact:true}).click()
    const plan=form.getByLabel(/План 1/)
    await plan.fill('12')
    await activate(jump)
    await expect(name).toBeFocused()
    await expect(name).toBeInViewport()
    await expect(name).toHaveValue('Первый комплекс')
    await expect(form.getByRole('listitem')).toContainText(exercise.name)
    await expect(plan).toHaveValue('12')
    await expect(date).toHaveValue('2005-05-05')
    expect(reads).toBe(2)
    expect(writes).toEqual([])
    expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  } finally { releaseInitial() }
})
