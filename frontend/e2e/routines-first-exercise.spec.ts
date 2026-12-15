import {expect, test} from '@playwright/test'

test('opens the first exercise form from a confirmed empty catalog without losing the draft', async ({page}) => {
  await page.setViewportSize({width:320,height:780})
  let release!: () => void
  const initial = new Promise<void>(resolve => { release = resolve })
  let reads=0, exerciseSaved=false
  const writes: string[]=[]
  await page.route('**/api/activity/exercises',async route=>{
    if (route.request().method()==='POST') {
      writes.push('exercise')
      const response=await route.fetch()
      expect(response.ok()).toBe(true)
      exerciseSaved=true
      return route.fulfill({response})
    }
    if (route.request().method()!=='GET') return route.continue()
    if (++reads===1) {
      await initial
      return route.fulfill({status:503})
    }
    return exerciseSaved ? route.continue() : route.fulfill({json:[]})
  })
  await page.route('**/api/activity/routines',async route=>{
    if (route.request().method()==='POST') writes.push('routine')
    await route.continue()
  })
  try {
    await page.goto('/?section=habits')
    await page.getByLabel('Логин').fill('synthetic-owner')
    await page.getByLabel('Пароль').fill('😀'.repeat(600))
    await page.getByRole('button',{name:'Войти',exact:true}).click()
    const date=page.getByLabel('День по Москве:')
    const day='2011-06-11', tag=crypto.randomUUID().slice(0,8)
    const title=`Первый комплекс ${tag}`, move=`Первое упражнение ${tag}`
    await date.fill(day)
    const section=page.getByRole('region',{name:'Комплексы упражнений'})
    const form=section.getByRole('form',{name:'Новый комплекс'})
    const shortcut=form.getByRole('button',{name:'Создать первое упражнение',exact:true})
    const exerciseName=page.getByLabel('Название упражнения',{exact:true})
    await section.getByRole('button',{name:'Создать комплекс',exact:true}).click()
    const draftName=form.getByLabel('Название комплекса',{exact:true})
    await draftName.fill(title)
    await expect(page.getByText('Загружаем упражнения…',{exact:true})).toBeVisible()
    await expect(shortcut).toHaveCount(0)
    release()
    await expect(page.getByText('Не удалось загрузить каталог упражнений.',{exact:true})).toBeVisible()
    await expect(shortcut).toHaveCount(0)
    await page.getByRole('button',{name:'Повторить загрузку упражнений'}).click()
    await shortcut.click()
    await expect(exerciseName).toBeFocused()
    await expect(exerciseName).toBeInViewport()
    await exerciseName.fill(move)
    await shortcut.press('Enter')
    await expect(exerciseName).toBeFocused()
    await expect(exerciseName).toHaveValue(move)
    expect(writes).toEqual([])
    await page.getByRole('button',{name:'Сохранить упражнение',exact:true}).click()
    const picker=form.getByLabel('Упражнение из каталога',{exact:true})
    await expect(picker.locator('option').filter({hasText:move})).toHaveCount(1)
    await expect(shortcut).toHaveCount(0)
    await expect(draftName).toHaveValue(title)
    await expect(date).toHaveValue(day)
    await form.getByLabel('Поиск упражнения в черновике').fill(`Нет ${tag}`)
    await expect(form.getByText('Упражнения по запросу не найдены.')).toBeVisible()
    await expect(shortcut).toHaveCount(0)
    await form.getByRole('button',{name:'Очистить поиск в черновике'}).click()
    await picker.selectOption({label:`${move} (повт.)`})
    await form.getByRole('button',{name:'Добавить в комплекс',exact:true}).click()
    expect(writes).toEqual(['exercise'])
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    await form.getByRole('button',{name:'Сохранить комплекс',exact:true}).click()
    await expect(section.getByText(title,{exact:true})).toBeVisible()
    expect(writes).toEqual(['exercise','routine'])
    await expect(date).toHaveValue(day)
  } finally { release() }
})
