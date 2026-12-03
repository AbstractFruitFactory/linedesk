// The desktop app's own tests in a running app (LIN-903). `ui.spec.ts`: the whole app against a local dev stack (sign-in through the browser, inbox, keyboard, menus, links, notifications, offline). `smoke.spec.ts`: an installed build on
// macOS or Windows (CI), its window, a password sign-in and a notification, with screenshots.
import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  timeout: 120_000,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'off' },
})
