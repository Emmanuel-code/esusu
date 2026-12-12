import { defineConfig, devices } from '@playwright/test'
export default defineConfig({
  testDir:       './tests/e2e',
  fullyParallel: false,
  retries:       process.env.CI ? 2 : 0,
  workers:       1,
  reporter:      [['html', { open: 'never' }], ['line']],
  timeout:       30_000,
  use: {
    baseURL:      process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000',
    trace:        'on-first-retry',
    screenshot:   'only-on-failure',
    storageState: 'tests/e2e/.auth/user.json',
  },
  projects: [
    { name: 'setup',    testMatch: '**/auth.setup.ts', use: { ...devices['Desktop Chrome'], storageState: undefined } },
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
  webServer: { command: 'npm run dev', url: 'http://localhost:3000', reuseExistingServer: !process.env.CI, timeout: 60_000 },
})
