import { expect, test } from '@playwright/test'

for (const [section, title, tab, action] of [
  ['habits', 'Привычки', 'Мои привычки', 'Добавить привычку'],
  ['books', 'Книги', 'Книги', 'Добавить книгу'],
] as const) {
  test(`opens ${section} after normal sign-in from its direct link`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 })
    const requests: string[] = []
    page.on('request', request => {
      const { pathname } = new URL(request.url())
      if (pathname.startsWith('/api/')) requests.push(`${request.method()} ${pathname}`)
    })
    let release = () => {}
    const pending = new Promise<void>(resolve => { release = resolve })
    await page.route('**/api/auth/session', async route => {
      await pending
      await route.continue()
    }, { times: 1 })

    const trackers = page.getByRole('navigation', { name: 'Страницы трекеров' })
    const login = page.getByRole('heading', { name: 'Вход в дневник', exact: true })
    const target = page.getByRole('heading', { name: title, exact: true, level: 1 })
    const add = page.getByRole('button', { name: action, exact: true })
    try {
      await page.goto(`/?section=${section}`)
      await expect(page.getByRole('status')).toHaveText('Проверяем вход…')
      await expect.poll(() => requests).toEqual(['GET /api/auth/session'])
      await expect(trackers).toHaveCount(0)
      await expect(add).toHaveCount(0)
      await expect(target).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Войти', exact: true })).toHaveCount(0)
    } finally {
      release()
    }

    await expect(login).toBeVisible()
    await expect(trackers).toHaveCount(0)
    await expect(add).toHaveCount(0)
    expect(requests).toEqual(['GET /api/auth/session'])
    await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
    await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
    await expect(target).toBeVisible()
    await expect(trackers.getByRole('link', { name: tab, exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(add).toBeEnabled()
    await expect(page).toHaveURL(url => url.searchParams.get('section') === section)
    await expect(login).toHaveCount(0)
  })
}
