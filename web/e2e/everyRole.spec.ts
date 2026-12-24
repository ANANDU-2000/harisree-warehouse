/** Owner, admin, manager and staff in the same shop at the same time: every main page opens for each of them, the Assistant answers in Malayalam and in English, and the one guide is there. */
import type { Browser, Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

type Role = 'owner' | 'admin' | 'manager' | 'staff'
const ROLES: Role[] = ['owner', 'admin', 'manager', 'staff']
const OFFICE = ['/home', '/stock', '/purchase', '/purchase/new', '/contacts', '/catalog', '/search', '/notifications', '/barcode/scan', '/settings', '/settings/ai-usage', '/settings/learning', '/settings/help']
const PAGES: Record<Role, string[]> = {
  owner: [...OFFICE, '/reports', '/reports/ai', '/settings/users', '/settings/business', '/settings/connected-ai', '/settings/backup', '/waiting'],
  admin: [...OFFICE, '/reports', '/settings/users'], manager: OFFICE,
  staff: ['/assistant', '/staff/home', '/staff/stock', '/staff/deliveries', '/staff/tasks', '/staff/search', '/staff/scan', '/staff/settings', '/notifications', '/settings/learning', '/settings/ai-usage', '/settings/help'],
}
let s: Seeded
let refresh: Record<Role, string>

test.beforeAll(async () => {
  s = await seed()
  const add = async (role: 'admin' | 'manager') => {
    const tag = `${Date.now()}${Math.floor(Math.random() * 1e6)}`, password = `Qa-${tag}-Pass1`, email = `qa${role}${tag}@example.com`
    const u = await call<{ generated_password?: string | null; login_email?: string | null }>(`/v1/businesses/${s.businessId}/users`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ full_name: `QA ${role}`, email, phone: `9${Math.floor(100000000 + Math.random() * 899999999)}`, role, password }) })
    return (await call<{ refresh_token: string }>('/v1/auth/login', { method: 'POST', body: JSON.stringify({ email: u.login_email ?? email, password: u.generated_password ?? password }) })).refresh_token
  }
  refresh = { owner: s.owner.refresh, staff: s.staff.refresh, admin: await add('admin'), manager: await add('manager') }
  const ref = await createSupplierAndItem(s, 'SURAJ TRADERS', 'KOLAM RICE 25KG')
  await createPurchase(s, ref, { qty: 5 })
  await call(`/v1/businesses/${s.businessId}/catalog-items/${ref.itemId}`, { method: 'PATCH', token: s.owner.access, body: JSON.stringify({ reorder_level: 30 }) })
})

/** All four people, each in a browser of their own, doing the same thing at once. */
async function together(browser: Browser, base: string, work: (p: Page, role: Role, bad: string[]) => Promise<void>) {
  const { viewport, isMobile, hasTouch } = test.info().project.use
  const bad: string[] = []
  await Promise.all(ROLES.map(async (role) => {
    const ctx = await browser.newContext({ baseURL: base, viewport, isMobile, hasTouch, serviceWorkers: 'block' })
    const page = await ctx.newPage()
    page.on('pageerror', (e) => bad.push(`${role} ${new URL(page.url()).pathname}: ${e.message}`))
    page.on('response', (r) => { if (r.status() >= 500 || (r.status() === 403 && !r.url().includes('/auth/'))) bad.push(`${role} ${new URL(page.url()).pathname}: ${r.status()} ${new URL(r.url()).pathname.replace(/[0-9a-f-]{36}/g, '#')}`) })
    await page.goto('/login')
    await page.evaluate((t) => localStorage.setItem('hx.refresh', t), refresh[role])
    await work(page, role, bad)
    await ctx.close()
  }))
  expect(bad).toEqual([])
}

test('every page opens for every role at the same time', async ({ browser, baseURL }) => {
  test.setTimeout(150_000)
  await together(browser, baseURL!, async (page, role, bad) => {
    for (const path of PAGES[role]) {
      await page.goto(path)
      await expect(page.locator('main, [data-testid$="-page"]').first()).toBeVisible({ timeout: 20_000 })
      await expect(page.locator('main .animate-pulse, main [aria-busy=true]')).toHaveCount(0, { timeout: 15_000 })
      const now = new URL(page.url()).pathname
      if (now !== path) bad.push(`${role}: ${path} went to ${now}`)
      if (await page.getByText(/^404$|Something went wrong|could not load/i).count()) bad.push(`${role}: ${path} shows a problem`)
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      if (over > 0) bad.push(`${role}: ${path} is ${over}px too wide`)
    }
  })
})

test('the Assistant answers every role in Malayalam and in English, with no AI key', async ({ browser, baseURL }) => {
  test.setTimeout(90_000)
  const ml = /[\u0D00-\u0D7F]/
  await together(browser, baseURL!, async (page, role) => {
    await page.goto('/assistant')
    await page.getByTestId('lang-switch').getByRole('button', { name: 'മലയാളം' }).click()
    await expect(page.getByTestId('assistant-greeting')).toHaveText(ml)
    const ideas = page.getByTestId('assistant-suggestions').getByRole('button')
    await expect(ideas).toHaveCount(3)
    for (const t of await ideas.allTextContents()) expect(t).toMatch(ml)
    const ask = async (q: string) => { await page.getByRole('textbox', { name: 'Message' }).fill(q); await page.getByTestId('assistant-send').click() }
    await ask('എന്താണ് കുറവ്?')
    const report = page.getByTestId('report')
    await expect(report.getByTestId('report-say')).toHaveText(ml)
    await expect(report.getByRole('heading')).toHaveText(/കുറവുള്ള സ്റ്റോക്ക്/)
    await expect(report.getByTestId('report-metrics')).not.toHaveText(/[A-Za-z]{3}/)
    await expect(report.getByTestId('report-say').locator('b').first()).toBeVisible()
    await page.screenshot({ path: `test-results/ml-${role}-${test.info().project.name}.png` })
    await page.getByTestId('lang-switch').getByRole('button', { name: 'English' }).click()
    await ask('What is low on stock?')
    await expect(page.getByTestId('report').getByTestId('report-say')).toHaveText(/low/)
    await expect(page.getByTestId('report').getByRole('heading')).toHaveText(/Low stock/)
    await page.screenshot({ path: `test-results/en-${role}-${test.info().project.name}.png` })
  })
})

test('the one guide: chapters for the role, both languages, a link to one part, shown on the real page', async ({ browser, baseURL }) => {
  test.setTimeout(90_000)
  await together(browser, baseURL!, async (page, role) => {
    await page.goto('/settings/help#fix')
    await expect(page.getByTestId('help-flow').getByRole('listitem')).toHaveCount(5)
    await expect(page.getByText('The app does not open', { exact: false })).toBeVisible()
    const topic = (t: string) => page.getByTestId('help-topic').filter({ hasText: t })
    await expect(topic('Set up the AI key (once)')).toHaveCount(role === 'owner' ? 1 : 0)
    await expect(topic('Connect ChatGPT or Claude')).toHaveCount(role === 'owner' ? 1 : 0)
    await expect(page.locator('#purchase-new')).toHaveCount(role === 'staff' ? 0 : 1)
    await page.getByTestId('lang-switch').getByRole('button', { name: 'മലയാളം' }).click()
    await expect(page.getByTestId('help-chapter').first()).toContainText('തുടക്കം')
    await page.screenshot({ path: `test-results/guide-${role}-${test.info().project.name}.png`, fullPage: true })
    const scan = page.locator('#scan')
    await scan.locator('summary').click()
    await scan.getByRole('button', { name: 'പേജിൽ കാണിക്കുക' }).click()
    await expect(page).toHaveURL(/\/scan$/)
    await expect(page.getByTestId('guide')).toHaveAttribute('data-topic', 'scan')
  })
})
