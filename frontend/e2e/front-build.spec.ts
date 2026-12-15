import { expect, test } from '@playwright/test'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const frontend = fileURLToPath(new URL('../', import.meta.url))
const run = promisify(execFile)
const builds = {
  first: '0123456789abcdef0123456789abcdef01234567',
  second: 'fedcba9876543210fedcba9876543210fedcba98',
  unlabelled: '',
}
type ClipboardProbe = Window & { copiedValues: string[]; allowCopy: () => void }

test('shows the loaded production SHA or explicitly reports an unlabelled build', async ({ context, page }, info) => {
  test.setTimeout(60_000)
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 720 })
  const tmp = await mkdtemp(join(tmpdir(), 'tracker-front-build-'))
  let current = 'first'
  try {
    await Promise.all(Object.entries(builds).map(([name, sha]) => run(process.execPath, [
      join(frontend, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', join(tmp, name),
    ], { cwd: frontend, env: { ...process.env, DIARY_FRONT_BUILD_SHA: sha } })))
    await context.route(url => url.pathname === '/' || /^\/assets\/[^/]+$/.test(url.pathname), route => {
      const pathname = new URL(route.request().url()).pathname
      return route.fulfill({ path: pathname === '/' ? join(tmp, current, 'index.html')
        : join(tmp, current, 'assets', basename(pathname)) })
    })
    await context.addInitScript(() => {
      const probe = window as unknown as ClipboardProbe
      probe.copiedValues = []
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: (value: string) => {
          probe.copiedValues.push(value)
          if (value.startsWith('f')) return Promise.reject(new DOMException('Denied', 'NotAllowedError'))
          return new Promise<void>(resolve => { probe.allowCopy = resolve })
        },
      } })
    })
    await page.goto('/?section=settings')
    const build = page.getByRole('region', { name: 'Версия интерфейса' })
    await expect(build).toHaveCount(0)
    await page.getByLabel('Логин', { exact: true }).fill('synthetic-owner')
    await page.getByLabel('Пароль', { exact: true }).fill('😀'.repeat(600))
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
    const copy = build.getByRole('button', { name: 'Скопировать SHA сборки' })
    const status = build.getByRole('status')
    await expect(build.locator('code')).toHaveText(builds.first)
    await copy.press('Enter')
    await expect(copy).toHaveAttribute('aria-disabled', 'true')
    await expect(status).toBeEmpty()
    await page.evaluate(() => (window as unknown as ClipboardProbe).allowCopy())
    await expect(status).toHaveText('SHA сборки скопирован.')
    expect(await page.evaluate(() => (window as unknown as ClipboardProbe).copiedValues)).toEqual([builds.first])

    current = 'second'
    await expect(build.locator('code')).toHaveText(builds.first)
    await page.reload()
    await expect(build.locator('code')).toHaveText(builds.second)
    await copy.press('Enter')
    await expect(status).toContainText('Не удалось скопировать автоматически.')
    const manual = build.getByRole('textbox', { name: 'SHA сборки', exact: true })
    await expect(manual).toBeFocused()
    await expect(manual).toHaveValue(builds.second)
    await expect(manual).toHaveAttribute('readonly', '')
    expect(await manual.evaluate(e => (e as HTMLInputElement).selectionEnd)).toBe(40)
    expect(await page.evaluate(() => (window as unknown as ClipboardProbe).copiedValues)).toEqual([builds.second])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    current = 'unlabelled'
    await page.reload()
    await expect(build.getByText('Сборка: неизвестна', { exact: true })).toBeVisible()
    await expect(copy).toHaveCount(0)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})
