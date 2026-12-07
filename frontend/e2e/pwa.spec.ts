import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('home-screen launch keeps access private and opens the quick actions', async ({ context, page, request }) => {
  await page.goto('/')
  const manifestUrl = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(manifestUrl).toBeTruthy()
  const manifest = await (await request.get(manifestUrl!)).json()
  expect(manifest).toMatchObject({ id: '/', scope: '/', start_url: '/', display: 'standalone' })
  expect(manifest.icons).toEqual(expect.arrayContaining([
    expect.objectContaining({ sizes: '192x192', purpose: 'any' }),
    expect.objectContaining({ sizes: '512x512', purpose: 'any' }),
    expect.objectContaining({ sizes: '512x512', purpose: 'maskable' }),
  ]))

  const appleIconUrl = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')
  expect(appleIconUrl).toBeTruthy()
  for (const { src, sizes } of [...manifest.icons, { src: appleIconUrl, sizes: '180x180' }]) {
    const dimensions = await page.evaluate(async (url: string) => {
      const icon = new Image()
      icon.src = url
      await icon.decode()
      return `${icon.naturalWidth}x${icon.naturalHeight}`
    }, src)
    expect(dimensions).toBe(sizes)
  }

  await page.goto(manifest.start_url)
  await expect(page.getByRole('heading', { name: 'Вход в дневник' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Записать сахар/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'К привычкам', exact: true })).toHaveCount(0)
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Календарь', exact: true, level: 1 })).toBeVisible()

  const relaunched = await context.newPage()
  await relaunched.goto(manifest.start_url)
  await relaunched.getByRole('button', { name: /Записать сахар/ }).click()
  await expect(relaunched.getByRole('heading', { name: 'Ввод сахара' })).toBeVisible()
  await relaunched.goto(manifest.start_url)
  await relaunched.getByRole('button', { name: /Добавить еду/ }).click()
  await expect(relaunched.getByRole('heading', { name: 'Ввод питания' })).toBeVisible()
  await relaunched.goto(manifest.start_url)
  const habitsShortcut = relaunched.getByRole('button', { name: 'К привычкам', exact: true })
  await expect(habitsShortcut).toBeInViewport()
  expect(await relaunched.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await habitsShortcut.click()
  const habitsHeading = relaunched.getByRole('heading', { name: 'Привычки', exact: true, level: 1 })
  await expect(habitsHeading).toBeFocused()
  await expect(habitsShortcut).toHaveCount(0)
  const name = `Зарядка ${randomUUID().slice(0, 8)}`
  await relaunched.getByLabel('Название', { exact: true }).fill(name)
  await relaunched.getByRole('button', { name: 'Добавить привычку' }).click()
  const daily = relaunched.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem').filter({ hasText: name })
  await expect(daily.getByRole('status')).toHaveText('Нет записи')
  await daily.getByRole('button', { name: 'Выполнено', exact: true }).click()
  await expect(daily.getByRole('status')).toHaveText('Выполнено')
  await relaunched.goBack()
  await expect(relaunched.getByRole('heading', { name: 'Календарь', exact: true, level: 1 })).toBeVisible()
  await expect(habitsShortcut).toBeVisible()
  expect(await relaunched.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0)
})
