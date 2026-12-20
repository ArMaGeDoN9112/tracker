import { expect, test } from '@playwright/test'

test('keeps known routine totals from older responses without guessing the duration count', async ({ page }) => {
  let end = '1989-03-31'
  const reads: string[] = []
  const writes: string[] = []
  let current = false
  let malformed = false
  await page.route(/\/api\/activity\/routine-completions\/summary\?/, async route => {
    const url = new URL(route.request().url())
    const days = url.searchParams.get('days')
    expect(url.searchParams.get('end')).toBe(end)
    reads.push(days ?? '')
    await route.fulfill({ json: {
      start: end === '0001-01-03' ? '0001-01-01' : days === '30' ? '1989-03-02' : '1989-03-25',
      end, completions: 3, total_minutes: days === '30' && !current ? null : 30,
      ...(malformed ? { completions_with_minutes: null } : current ? { completions_with_minutes: 2 } : {}),
    } })
  })
  await page.goto('/?section=habits')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const day = page.getByLabel('День по Москве:')
  await day.fill(end)
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) {
      writes.push(request.method())
    }
  })
  const summary = page.getByRole('region', { name: 'Сводка активности', exact: true })
  const routines = summary.getByRole('group', { name: 'Итоги комплексов', exact: true })
  await summary.getByRole('button', { name: 'Сводка активности', exact: true }).click()
  await expect(routines.getByText('Выполнено комплексов: 3', { exact: true })).toBeVisible()
  await expect(routines.getByText('Записано: 30 мин', { exact: true })).toBeVisible()
  await expect(routines.getByText(/из 3 выполнений/)).toHaveCount(0)

  await summary.getByRole('button', { name: '30 дней', exact: true }).click()
  await expect(routines.getByText('Длительность не указана', { exact: true })).toBeVisible()
  await expect(routines.getByText('Выполнено комплексов: 3', { exact: true })).toBeVisible()

  malformed = true
  await summary.getByRole('button', { name: '7 дней', exact: true }).click()
  await expect(routines.getByRole('alert')).toBeVisible()
  await expect(routines.getByRole('heading')).toHaveCount(0)
  await expect(routines.getByText(/Записано:/)).toHaveCount(0)
  malformed = false
  current = true
  await routines.getByRole('button', { name: 'Повторить загрузку сводки комплексов', exact: true }).click()
  await expect(routines.getByText('Записано: 30 мин (для 2 из 3 выполнений)', { exact: true })).toBeVisible()
  await expect(day).toHaveValue(end)
  end = '0001-01-03'
  await day.fill(end)
  await expect(routines.getByRole('heading', { name: 'Итоги комплексов за 3 дня', exact: true })).toBeVisible()
  expect(reads).toEqual(['7', '30', '7', '7', '7'])
  expect(writes).toEqual([])
})
