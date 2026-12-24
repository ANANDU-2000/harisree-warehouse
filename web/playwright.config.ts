import { defineConfig, devices } from '@playwright/test'

// E2E_SLOT=1 or 2 gives a run its own ports and database, so phone, tablet and desktop can run at the same time:
// `E2E_SLOT=1 npx playwright test --project=tablet`
const slot = Number(process.env.E2E_SLOT ?? 0)
const api = `http://127.0.0.1:${8010 + slot}`, web = `http://127.0.0.1:${5173 + slot * 10}`

export default defineConfig({
  testDir: 'e2e',
  outputDir: `test-results/${slot}`,
  timeout: 30_000,
  fullyParallel: false,
  // One worker per run: the e2e backend uses SQLite, which locks under concurrent writers; production runs Postgres.
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: web, trace: 'retain-on-failure' },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 393, height: 851 } } },
    { name: 'tablet', use: { viewport: { width: 768, height: 1024 } } },
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    { command: 'node e2e/start-backend.mjs', url: `${api}/health/live`, reuseExistingServer: true, timeout: 120_000 },
    { command: `npm run dev -- --host 127.0.0.1 --port ${5173 + slot * 10} --strictPort`, url: web, reuseExistingServer: true, timeout: 60_000, env: { API_PROXY_TARGET: api, VITE_CACHE_DIR: `node_modules/.vite-e2e${slot || ''}` } },
  ],
})
