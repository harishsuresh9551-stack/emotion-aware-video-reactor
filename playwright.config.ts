import { defineConfig } from '@playwright/test'

const externalUrl = process.env.SENTIENCE_TEST_URL
const site = new URL(externalUrl ?? 'http://localhost:4173/emotion-aware-video-reactor/')
if (!site.pathname.endsWith('/')) site.pathname += '/'
const baseURL = site.href
const developmentCertificate = site.protocol === 'https:' && ['localhost', '127.0.0.1'].includes(site.hostname)

export default defineConfig({
  testDir: './tests',
  testMatch: '*.browser.spec.ts',
  timeout: 60_000,
  workers: 1,
  use: {
    browserName: 'chromium',
    channel: process.env.SENTIENCE_BROWSER || undefined,
    baseURL,
    ignoreHTTPSErrors: developmentCertificate,
    viewport: { width: 1440, height: 1000 },
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--enable-unsafe-swiftshader'] },
    trace: 'retain-on-failure',
  },
  webServer: externalUrl ? undefined : {
    command: 'npm run preview -- --host localhost --port 4173 --strictPort',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
})
