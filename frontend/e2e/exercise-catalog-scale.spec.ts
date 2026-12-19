import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('reaches and opens the correct exercise with Tab at 320px and doubled text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  await expect(day).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const headers = { Origin: 'https://localhost:5173', 'X-CSRF-Token':
    (await (await page.request.get('/api/auth/csrf')).json()).csrf_token }
  const tag = randomUUID().slice(0, 8)
  const names = ['А', 'Б', 'В'].map(letter => tag + letter + 'Упражнение'.repeat(10))
  for (const [index, name] of names.entries()) {
    const response = await page.request.post('/api/activity/exercises', { headers, data: {
      operation_id: randomUUID(), name, kind: (['time', 'repetitions', 'check'] as const)[index],
    } })
    expect(response.ok()).toBe(true)
  }
  await page.reload()
  const selectedDay = '2011-06-11'
  await day.fill(selectedDay)

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(path)
  })
  const catalog = page.getByRole('region', { name: 'Каталог упражнений', exact: true })
  const search = catalog.getByRole('searchbox', { name: 'Поиск упражнений по названию', exact: true })
  await search.fill(tag)
  const rows = catalog.getByRole('list', { name: 'Сохранённые упражнения' }).getByRole('listitem')
  await expect(rows).toHaveCount(3)
  await expect(rows.locator('strong')).toHaveText(names)
  const font = await rows.first().locator('strong').evaluate(el => parseFloat(getComputedStyle(el).fontSize))
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  expect(await rows.first().locator('strong').evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(font * 2)

  const checkNoHorizontalScroll = async () => {
    expect(await page.evaluate(() =>
      window.scrollX === 0 && document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  }
  await checkNoHorizontalScroll()
  await search.press('Tab')
  await expect(catalog.getByRole('button', { name: 'Очистить поиск упражнений', exact: true })).toBeFocused()
  let previousScroll = 0
  for (const [index, name] of names.entries()) {
    const button = rows.nth(index).getByRole('button', { name: `Переименовать: ${name}`, exact: true })
    await page.keyboard.press('Tab')
    await expect(button).toBeFocused()
    await expect(button).toBeInViewport()
    const title = rows.nth(index).getByText(name, { exact: true })
    expect(await title.evaluate(element => {
      const row = element.closest('li')!.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(element)
      const lines = [...range.getClientRects()].filter(line => line.width > 0)
      return lines.length > 1 && lines.every(line => line.left >= row.left - 1 && line.right <= row.right + 1)
    })).toBe(true)
    const scroll = await page.evaluate(() => window.scrollY)
    if (index === names.length - 1) expect(scroll).toBeGreaterThan(previousScroll)
    if (index === 0) previousScroll = scroll
  }
  await checkNoHorizontalScroll()
  await page.keyboard.press('Enter')
  const editor = catalog.getByRole('form', { name: 'Переименование упражнения' })
  const nameInput = editor.getByLabel('Новое название', { exact: true })
  await expect(nameInput).toBeFocused()
  await expect(nameInput).toHaveValue(names[2])
  await expect(nameInput).toBeInViewport()
  await checkNoHorizontalScroll()
  await editor.getByRole('button', { name: 'Отменить переименование', exact: true }).press('Enter')
  await expect(catalog.getByRole('heading', { name: 'Каталог упражнений' })).toBeFocused()
  await expect(editor).toHaveCount(0)
  await expect(rows.locator('strong')).toHaveText(names)
  await expect(day).toHaveValue(selectedDay)
  expect(writes).toEqual([])
})
