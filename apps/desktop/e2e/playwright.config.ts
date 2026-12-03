// The desktop app's own tests in a running app (LIN-903). `flow.spec.ts`: the whole sign-in hand-back, the inbox and
// a call's notification against a local dev stack (apps/desktop/README.md). `smoke.spec.ts`: an installed build on
// macOS or Windows (CI), its window, a password sign-in and a notification, with screenshots.
import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  timeout: 120_000,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'off' },
})
