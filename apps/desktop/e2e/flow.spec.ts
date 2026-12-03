// Against a local dev stack (E2E_SERVER, its demo data seeded, a GitHub app configured with any id: GitHub itself is
// never reached): the app shows the sign-in page; "Continue with GitHub" opens the server's sign-in page in "the
// system browser" (here a second Chromium the test drives); that browser signs in (by password, after the start, in
// place of GitHub), confirms, and hands the one-use code to the app's loopback port; the app redeems it and shows the
// inbox. Then a running call becomes urgent and the app shows its notification. Screenshots in E2E_SHOTS.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { _electron as electron, chromium, expect, test } from '@playwright/test'

const server = process.env.E2E_SERVER ?? 'http://localhost:5173'
const email = process.env.E2E_EMAIL ?? 'mike@brightwater.example'
const password = process.env.E2E_PASSWORD ?? 'brightwater-demo'
const shots = process.env.E2E_SHOTS ?? join(import.meta.dirname, 'shots')
mkdirSync(shots, { recursive: true })

test('sign-in through the browser, inbox, urgent call notification', async () => {
  const app = await electron.launch({
    args: [join(import.meta.dirname, '..')],
    env: { ...process.env, LINEDESK_DESKTOP_SERVER: server },
  })
  // "The system browser": every address the app hands to the system lands here.
  await app.evaluate(({ shell }) => {
    const g = globalThis as { opened?: string[] }
    g.opened = []
    shell.openExternal = async (url: string) => {
      g.opened!.push(url)
    }
  })
  await app.evaluate(({ Notification }) => {
    const g = globalThis as { shown?: { title: string; body: string }[] }
    g.shown = []
    const show = Notification.prototype.show
    Notification.prototype.show = function (this: Electron.Notification) {
      g.shown!.push({ title: this.title, body: this.body })
      return show.call(this)
    }
  })
  const win = await app.firstWindow()
  // Signed out, as a new install: an earlier run's session and data go.
  await app.evaluate(({ session }) => session.defaultSession.clearStorageData())
  await win.reload()
  await win.setViewportSize({ width: 1280, height: 800 })
  await expect(win.getByRole('heading', { name: /Sign in to/ })).toBeVisible({ timeout: 30_000 })
  expect(await win.evaluate(() => typeof (window as { linedeskDesktop?: unknown }).linedeskDesktop)).toBe('object')
  await win.screenshot({ path: join(shots, '1-sign-in.png') })

  await win.getByRole('button', { name: /GitHub/ }).click()
  const start = await expect
    .poll(() => app.evaluate(() => (globalThis as { opened?: string[] }).opened?.[0]), { timeout: 15_000 })
    .toMatch(/\/app-sign-in\?provider=github&challenge=[\w-]{43}&port=\d+$/)
    .then(() => app.evaluate(() => (globalThis as { opened?: string[] }).opened![0]!))

  const browser = await chromium.launch()
  const page = await browser.newPage()
  // The page posts the challenge (a cookie of this browser), then leaves for GitHub: stopped here.
  await page.route('https://github.com/**', route => route.abort())
  const started = page.waitForResponse(r => r.url().endsWith('/api/auth/app-sign-in/start'))
  await page.goto(start).catch(() => {})
  expect((await started).ok()).toBe(true)
  // In place of GitHub: a sign-in of this browser after the start.
  const signedIn = await page.request.post(`${server}/api/auth/sign-in/email`, {
    data: { email, password },
    headers: { origin: server },
  })
  expect(signedIn.ok()).toBe(true)
  const port = new URL(start).searchParams.get('port')
  await page.goto(`${server}/app-sign-in?done=1&port=${port}`)
  await expect(page.getByText(`on this computer. The app is then signed in as ${email}`)).toBeVisible()
  await page.screenshot({ path: join(shots, '2-browser-confirm.png') })
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(/\/app-sign-in\/back\?desktop=1$/)
  await expect(page.getByText('Go back to the Linedesk app. You can close this tab.')).toBeVisible()
  await page.screenshot({ path: join(shots, '3-browser-done.png') })
  // The browser's own session ended with the hand-back.
  expect(await (await page.request.get(`${server}/api/auth/get-session`)).json()).toBeNull()
  await browser.close()

  await expect(win.getByRole('navigation').first()).toBeVisible({ timeout: 30_000 })
  await expect(win.locator('[data-call-id]').first()).toBeVisible({ timeout: 30_000 })
  await win.screenshot({ path: join(shots, '4-inbox.png') })

  // A call becomes urgent while the window is closed (the app keeps running): the app shows it. E2E_URGENT is a
  // command that sets a running call of the demo workspace urgent (E2E_URGENT_RESET, run first, sets it back).
  if (process.env.E2E_URGENT) {
    const { execSync } = await import('node:child_process')
    if (process.env.E2E_URGENT_RESET) execSync(process.env.E2E_URGENT_RESET, { stdio: 'inherit' })
    await win.waitForTimeout(3000)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible())).toBe(false)
    execSync(process.env.E2E_URGENT, { stdio: 'inherit' })
    await expect
      .poll(() => app.evaluate(() => (globalThis as { shown?: { title: string }[] }).shown?.map(s => s.title)), {
        timeout: 30_000,
      })
      .toContainEqual(expect.stringMatching(/^Urgent: /))
  }
  await app.close()
})
