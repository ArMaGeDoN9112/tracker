import { expect, test } from '@playwright/test'

test('keeps an explicit skip visible in both reading periods without any pages', async ({ page }, info) => {
  const phone = info.project.name === 'phone'
  if (phone) await page.setViewportSize({ width: 320, height: 720 })
  const year = phone ? 1987 : 1986
  const skippedDay = `${year}-02-28`
  const selectedDay = `${year}-03-02`

  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const date = page.getByLabel('День по Москве:', { exact: true })
  const reading = page.getByRole('region', { name: 'Чтение', exact: true })
  await date.fill(skippedDay)
  await expect(reading.getByRole('status')).toHaveText('Нет записи')
  await reading.getByRole('button', { name: 'Не читал', exact: true }).click()
  await expect(reading.getByRole('status')).toHaveText('Не выполнено')

  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) writes.push(pathname)
  })
  await date.fill(selectedDay)
  await expect(reading.getByRole('status')).toHaveText('Нет записи')
  const summary = reading.getByRole('region', { name: 'Сводка чтения', exact: true })
  await summary.getByRole('button', { name: 'Сводка чтения', exact: true }).click()
  await summary.getByText('Чтение по дням', { exact: true }).click()
  await summary.getByRole('button', { name: 'Итоги по книгам', exact: true }).click()
  const days = summary.getByRole('list', { name: 'Дни чтения', exact: true })
  const skipRow = days.getByRole('listitem').filter({
    has: page.getByRole('button', { name: `Открыть день чтения 28.02.${year}`, exact: true }),
  })

  for (const period of [7, 30, 7]) {
    const button = summary.getByRole('button', { name: `${period} дней`, exact: true })
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(summary.getByRole('status')).toHaveText('Всего: 0 стр.')
    await expect(summary.getByText('Дни с чтением: 0', { exact: true })).toBeVisible()
    await expect(summary.getByText('Пропуски: 1', { exact: true })).toBeVisible()
    await expect(summary.getByText(`Дни без записи: ${period - 1}`, { exact: true })).toBeVisible()
    await expect(days.getByRole('listitem')).toHaveCount(period)
    await expect(skipRow.getByText('Пропуск', { exact: true })).toBeVisible()
    await expect(days.getByText('Пропуск', { exact: true })).toHaveCount(1)
    await expect(days.getByText('Нет записи', { exact: true })).toHaveCount(period - 1)
    await expect(summary.getByText('За этот период нет записей по книгам.', { exact: true })).toBeVisible()
    await expect(summary.getByRole('list', { name: 'Страницы по книгам за период' })).toHaveCount(0)
    await expect(date).toHaveValue(selectedDay)
  }
  expect(writes).toEqual([])
})
