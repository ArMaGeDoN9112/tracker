import { openSection } from './navigation'
import { test, expect } from '@playwright/test'

test('settings show backup delay, local-only copy and sanitized failure', async ({ page }) => {
  await page.route('**/api/backup-status', route => route.fulfill({ json: {
    last_external_success: null, last_local_success: '2026-10-19T00:00:00Z',
    last_verification: '2026-10-19T01:00:00Z', overdue: true,
    error: 'Запуск не завершён: проверьте хранилище.', verification_error: 'Проверка восстановления не прошла.',
  } }))
  await page.goto('/?section=diary')
  await expect(page.getByRole('heading', { name: 'Резервное копирование' })).toHaveCount(0)
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.getByLabel('Комментарий', { exact: true }).fill('Черновик перед проверкой копий')
  await page.getByRole('link', { name: 'Проверить резервирование' }).click()
  const backup = page.getByRole('region', { name: 'Резервное копирование' })
  await expect(backup).toContainText('внешняя копия: ещё не было')
  await expect(backup).toContainText('Локальная тестовая копия')
  await expect(backup).toContainText('19.10.2026, 03:00')
  await expect(backup).not.toContainText(/GMT|МСК|\d{2}:\d{2}:\d{2}/)
  await expect(backup.getByRole('alert')).toHaveCount(3)
  await expect(backup).toContainText('26 часов')
  await expect(backup).toContainText('Проверка восстановления не прошла')
  await openSection(page, 'Ввод сахара')
  await expect(page.getByLabel('Комментарий', { exact: true })).toHaveValue('')
})

test('backup state loads once and stays unchanged while the page is open', async ({ page }) => {
  await page.clock.install()
  let reads = 0
  let fail = false
  await page.route('**/api/backup-status', route => {
    reads++
    return fail ? route.abort('failed') : route.fulfill({ json: {
      last_external_success: '2026-10-19T12:00:00Z', last_local_success: null,
      last_verification: '2026-10-19T13:00:00Z', overdue: false, error: null, verification_error: null,
    } })
  })
  await page.goto('/?section=diary')
  expect(reads).toBe(0)
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect.poll(() => reads).toBe(1)
  await expect(page.getByRole('link', { name: 'Проверить резервирование' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Настройки', exact: true }).click()
  const backup = page.getByRole('region', { name: 'Резервное копирование' })
  await expect(backup).toContainText('19.10.2026, 15:00')
  expect(reads).toBe(1)
  fail = true
  await page.clock.fastForward(60001)
  await expect(backup).toContainText('19.10.2026, 15:00')
  expect(reads).toBe(1)
  await openSection(page, 'Ввод сахара')
  await expect(page.getByRole('link', { name: 'Проверить резервирование' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Выйти', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Вход в дневник' })).toBeVisible()
  await page.clock.fastForward(120001)
  expect(reads).toBe(1)
})

test('settings replace verified backup facts with unknown on 503 and recover on reopening', async ({ page }) => {
  const reads: string[] = []
  const unexpectedApiRequests: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    const method = request.method()
    if (path === '/api/export' ||
        (path.startsWith('/api/') && method !== 'GET' && path !== '/api/auth/login')) {
      unexpectedApiRequests.push(`${method} ${path}`)
    }
  })
  let unavailable = false
  let stamp = '19'
  await page.route('**/api/backup-status', route => {
    reads.push(route.request().method())
    if (unavailable) return route.fulfill({ status: 503, json: { detail: 'Synthetic temporary failure' } })
    return route.fulfill({ json: {
      last_external_success: `2026-10-${stamp}T12:00:00Z`,
      last_local_success: null,
      last_verification: `2026-10-${stamp}T13:00:00Z`,
      overdue: false, error: null, verification_error: null,
    } })
  })

  await page.goto('/?section=settings')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const backup = page.getByRole('region', { name: 'Резервное копирование' })
  const created = backup.getByText('Внешняя копия создана', { exact: false })
  const lastVerification = backup.getByText('Последняя успешная проверка восстановления:', { exact: true })
  await expect(created).toBeVisible()
  await expect(lastVerification).toBeVisible()
  await expect(backup).toContainText('19.10.2026, 16:00')
  await expect(backup.getByRole('alert')).toHaveCount(0)

  unavailable = true
  await page.reload()
  await expect(backup.getByRole('alert')).toContainText('Состояние резервирования неизвестно.')
  await expect(created).toHaveCount(0)
  await expect(lastVerification).toHaveCount(0)
  await expect(backup).not.toContainText('19.10.2026')
  await expect(backup).not.toContainText('Synthetic temporary failure')

  unavailable = false
  stamp = '20'
  await page.reload()
  await expect(created).toBeVisible()
  await expect(lastVerification).toBeVisible()
  await expect(backup).toContainText('20.10.2026, 16:00')
  await expect(backup).not.toContainText('19.10.2026')
  await expect(backup.getByRole('alert')).toHaveCount(0)
  expect(reads).toEqual(['GET', 'GET', 'GET'])
  expect(unexpectedApiRequests).toEqual([])
})

test('delayed backup success from a previous login cannot replace a newer unknown state', async ({ page }) => {
  await page.clock.install()
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let reads = 0
  await page.route('**/api/backup-status', async route => {
    if (++reads > 1) { await route.abort('failed'); return }
    await gate
    await route.fulfill({ json: { last_external_success: '2026-10-19T12:00:00Z', last_local_success: null,
      last_verification: null, overdue: false, error: null, verification_error: null } })
  })
  await page.goto('/?section=settings')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const backup = page.getByRole('region', { name: 'Резервное копирование' })
  await expect(backup.getByRole('status')).toContainText('Проверяем резервирование')
  await page.getByRole('button', { name: 'Выйти', exact: true }).click()
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(backup).toContainText('Состояние резервирования неизвестно')
  const previous = page.waitForResponse('**/api/backup-status')
  release()
  await previous
  await page.clock.runFor(32)
  await expect(backup).toContainText('Состояние резервирования неизвестно')
  await expect(backup).not.toContainText('19.10.2026')
})

test('settings show an unknown UI build during development, including after reload', async ({ page }) => {
  await page.goto('/?section=settings')
  const build = page.getByRole('region', { name: 'Версия интерфейса' })
  await expect(build).toHaveCount(0)
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(build).toContainText('Сборка: неизвестна')
  await page.reload()
  await expect(build).toContainText('Сборка: неизвестна')
  await expect(build.getByRole('button', { name: 'Скопировать SHA сборки' })).toHaveCount(0)
})

test('keyboard warning opens backup details without resetting the Tracker day', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.route('**/api/backup-status', route => route.fulfill({ json: {
    last_external_success: null, last_local_success: null, last_verification: null,
    overdue: true, error: null, verification_error: null,
  } }))
  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const day = page.getByLabel('День по Москве:')
  await expect(day).toBeVisible()
  await day.fill('2008-07-14')
  const link = page.getByRole('link', { name: 'Проверить резервирование', exact: true })
  const navSettings = page.getByRole('link', { name: 'Настройки', exact: true })
  const detail = page.getByRole('heading', { name: 'Резервное копирование', exact: true })
  await page.getByRole('link', { name: 'Книги', exact: true }).focus()
  await page.keyboard.press('Tab')
  await expect(link).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(detail).toBeFocused()
  await expect(page.getByRole('region', { name: 'Резервное копирование' }).getByRole('alert')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.goBack()
  await expect(day).toHaveValue('2008-07-14')
  await expect(page.getByRole('heading', { name: 'Привычки', exact: true })).toBeFocused()
  await navSettings.press('Enter')
  await expect(page.getByRole('heading', { name: 'Настройки', exact: true, level: 1 })).toBeFocused()
  await expect(detail).not.toBeFocused()
  await page.goBack()
  await expect(day).toHaveValue('2008-07-14')
})
