import { expect, test } from '@playwright/test'

test('editing an archived habit description leaves the archive date unavailable for marks', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const id = '260dc76f-5a0e-4798-975c-0343b090a24b'
  const name = 'Синтетическая архивная карточка'
  const prior = '2026-01-31'
  const archive = '2026-02-01'
  const oldDescription = 'Старое описание'
  const newDescription = 'Новое описание без изменения истории'
  const metadataPath = `/api/habits/${id}/metadata`
  let description = oldDescription
  let revision = 1
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/habits') && request.method() !== 'GET') writes.push(`${request.method()} ${path}`)
  })
  // Replay the archive boundary independently of wall-clock time; the matching
  // Python lifecycle test exercises real writes and revision checks.
  await page.route(/\/api\/habits$/, route => route.fulfill({ json: [{
    id, name, kind: 'check', created_at: `${prior}T08:00:00Z`, description, revision, unit: null,
  }] }))
  await page.route('**/api/habits/lifecycle?day=*', route => {
    const day = new URL(route.request().url()).searchParams.get('day')
    return route.fulfill({ json: {
      day, today: archive, next_effective_day: '2026-02-02',
      habits: [{
        habit_id: id, status: day === prior ? 'active' : 'archived', today_status: 'archived',
        revision: 1, archived_since: day === prior ? null : archive, scheduled: null,
      }],
    } })
  })
  await page.route(/\/api\/habits\/marks(?:\?|$)/, route => {
    const day = new URL(route.request().url()).searchParams.get('day') ?? archive
    return route.fulfill({ json: {
      day, cleared_marks: [], marks: day === prior ? [{
        id: 'ade6f4f8-3351-420e-8281-9c3d6c6d5aa9', habit_id: id, day, status: 'done',
        revision: 1, source: 'manual', completion_id: null, updated_at: `${prior}T08:10:00Z`,
      }] : [],
    } })
  })
  await page.route(`**${metadataPath}`, route => {
    expect(route.request().method()).toBe('PUT')
    expect(route.request().postDataJSON()).toEqual({
      name, description: newDescription, expected_revision: 1, operation_id: expect.any(String),
    })
    description = newDescription
    revision += 1
    return route.fulfill({ json: { result_id: id, revision } })
  })

  await page.goto('/?section=habits')
  await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
  await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const day = page.getByLabel('День по Москве:', { exact: true })
  const card = page.getByRole('list', { name: 'Список привычек на день' }).getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) })
  const marks = card.getByRole('group', { name: `Отметка: ${name}`, exact: true })
  const openArchive = page.getByRole('button', { name: 'Показать архив (1)', exact: true })
  const expectArchive = async () => {
    await expect(day).toHaveValue(archive)
    await expect(card.getByText('Состояние на выбранный день: В архиве', { exact: true })).toBeVisible()
    await expect(card.locator(`time[datetime="${archive}"]`)).toBeVisible()
    await expect(marks).toHaveCount(0)
  }
  await expect(day).toHaveValue(archive)
  await openArchive.click()
  await expectArchive()
  await card.getByRole('button', { name: `Изменить карточку: ${name}`, exact: true }).click()
  const editor = page.getByRole('form', { name: 'Редактирование карточки привычки' })
  const field = editor.getByLabel('Описание привычки (необязательно)', { exact: true })
  await expect(field).toHaveValue(oldDescription)
  await field.fill(newDescription)
  await editor.getByRole('button', { name: 'Сохранить карточку', exact: true }).click()
  await expect(page.getByText('Карточка привычки сохранена.', { exact: true })).toBeVisible()
  await expect(card.getByText(newDescription, { exact: true })).toBeVisible()
  await expectArchive()

  await page.reload()
  await openArchive.click()
  await expect(card.getByText(newDescription, { exact: true })).toBeVisible()
  await expectArchive()
  await day.fill(prior)
  await expect(card.getByText('Состояние на выбранный день: Активна', { exact: true })).toBeVisible()
  await expect(marks.getByRole('button', { name: 'Выполнено', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(card.getByText(newDescription, { exact: true })).toBeVisible()
  await day.fill(archive)
  await expectArchive()
  expect(writes).toEqual([`PUT ${metadataPath}`])
})
