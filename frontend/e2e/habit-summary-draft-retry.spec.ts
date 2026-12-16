import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('keeps an unsaved habit through a failed summary request and retry', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/')
  await page.getByLabel('Логин').fill('synthetic-owner')
  await page.getByLabel('Пароль').fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.getByRole('link', { name: 'Привычки', exact: true }).click()

  const day = page.getByLabel('День по Москве:', { exact: true })
  await expect(day).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  const form = page.getByRole('region', { name: 'Новая привычка', exact: true })
  const name = form.getByLabel('Название', { exact: true })
  const kind = form.getByLabel('Как отслеживать')
  const unit = form.getByLabel('Единица измерения')
  const description = form.getByLabel('Описание (необязательно)', { exact: true })
  const draftName = 'Заметки после чтения'
  const draftDescription = 'Выписать одну мысль'
  // The summary is only available after the first habit has been created.
  const savedName = `Чтение ${randomUUID().slice(0, 8)}`
  await name.fill(savedName)
  await form.getByRole('button', { name: 'Добавить привычку', exact: true }).click()
  await expect(page.getByRole('list', { name: 'Список привычек на день' })
    .getByText(savedName, { exact: true })).toBeVisible()
  await expect(name).toHaveValue('')
  const end = '1992-09-10'
  await day.fill(end)

  await name.fill(draftName)
  await kind.selectOption('quantity')
  await unit.fill('строк')
  await description.fill(draftDescription)

  const reads: string[] = []
  const writes: string[] = []
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${pathname}`)
    }
  })
  let releaseRetry!: () => void
  const retryResponse = new Promise<void>(resolve => { releaseRetry = resolve })
  await page.route(/\/api\/habits\/summary\?/, async route => {
    const query = new URL(route.request().url()).searchParams
    reads.push(`${route.request().method()} ${query.get('days')}/${query.get('end')}`)
    if (reads.length === 1) return route.fulfill({ status: 503, json: {} })
    await retryResponse
    await route.continue()
  })

  async function checkDraft() {
    await expect(name).toHaveValue(draftName)
    await expect(kind).toHaveValue('quantity')
    await expect(unit).toHaveValue('строк')
    await expect(description).toHaveValue(draftDescription)
    await expect(day).toHaveValue(end)
    await expect(form.getByRole('button', { name: 'Добавить привычку', exact: true })).toBeEnabled()
    expect(writes).toEqual([])
  }

  const summary = page.getByRole('region', { name: 'Сводка привычек', exact: true })
  try {
    await summary.getByRole('button', { name: 'Сводка привычек', exact: true }).press('Enter')
    await expect(summary.getByRole('alert')).toHaveText('Не удалось загрузить сводку.')
    await checkDraft()
    await summary.getByRole('button', { name: 'Повторить загрузку сводки', exact: true }).press('Enter')
    await expect(summary.getByText('Загружаем сводку…', { exact: true })).toBeVisible()
    await checkDraft()
  } finally { releaseRetry() }

  await expect(summary.getByText('В этом периоде нет привычек для сводки.', { exact: true })).toBeVisible()
  await expect(summary.getByRole('alert')).toHaveCount(0)
  await checkDraft()
  expect(reads).toEqual([`GET 7/${end}`, `GET 7/${end}`])
})
