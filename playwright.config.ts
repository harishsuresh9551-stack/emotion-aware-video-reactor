import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch: '*.browser.spec.ts',
  timeout: 60_000,
  workers: 1,
  use: {
    browserName: 'chromium',
    channel: process.env.SENTIENCE_BROWSER || undefined,
    baseURL: 'http://localhost:4173',
    viewport: { width: 1440, height: 1000 },
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--enable-unsafe-swiftshader'] },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run preview -- --host localhost --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
})
