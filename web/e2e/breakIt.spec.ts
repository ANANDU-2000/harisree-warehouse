/** Try to break the app: every page of every role, every field with strange words, and (MONKEY=1) every button. No crash, no server fault, nothing too wide, no price for staff. */
import type { Browser, Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { createLead, createPurchase, createSupplierAndItem, call, seed, type Seeded } from './seed'

type Role = 'owner' | 'admin' | 'manager' | 'staff'
let s: Seeded
let refresh: Record<Role, string>
let ids: Record<string, string>

test.beforeAll(async () => {
  s = await seed()
  refresh = { owner: s.owner.refresh, staff: s.staff.refresh, admin: (await createLead(s, 'admin')).refresh, manager: (await createLead(s, 'manager')).refresh }
  const ref = await createSupplierAndItem(s, 'BREAK TRADERS', 'BREAK RICE 25KG')
  const bill = await createPurchase(s, ref, { qty: 5 })
  const cat = (await call<{ id: string }[]>(`/v1/businesses/${s.businessId}/item-categories`, { token: s.owner.access }))[0]!
  const type = (await call<{ id: string }[]>(`/v1/businesses/${s.businessId}/item-categories/${cat.id}/category-types`, { token: s.owner.access }))[0]
  ids = { itemId: ref.itemId, catalogItemId: ref.itemId, supplierId: ref.supplierId, purchaseId: bill.id, categoryId: cat.id, typeId: type?.id ?? cat.id, itemKey: ref.itemId }
})

const OWNER = ['/home', '/home/activity', '/home/breakdown-more', '/stock', '/reports', '/reports/ai', '/purchase', '/purchase/new', '/purchase/edit/:purchaseId', '/purchase/detail/:purchaseId', '/purchase/receive/:purchaseId', '/purchase/scan-draft', '/search',
  '/catalog', '/catalog/taxonomy', '/catalog/new-category', '/catalog/category/:categoryId', '/catalog/category/:categoryId/new-subcategory', '/catalog/category/:categoryId/type/:typeId', '/catalog/item/create', '/catalog/quick-add', '/catalog/item/:itemId', '/catalog/item/:itemId/edit', '/catalog/item/:itemId/ledger', '/catalog/item/:itemId/purchase-history', '/catalog/item/:itemId/timeline', '/catalog/duplicates', '/catalog/missing-codes', '/catalog/setup-reorder-levels', '/item-analytics/:itemKey', '/item-analytics/x',
  '/contacts', '/contacts/category', '/contacts/supplier/new', '/suppliers/quick-create', '/supplier/:supplierId', '/supplier/:supplierId/ledger', '/supplier/:supplierId/batch-items', '/brokers/quick-create',
  '/stock/:itemId/history', '/stock/changes', '/stock/low-stock', '/stock/reorder', '/stock/reorder-suggestions', '/stock/opening-setup', '/stock/staff-purchases', '/stock/today-feed', '/stock/movement', '/stock/dead', '/stock/slow-moving', '/stock/fast-moving', '/stock/intelligence/:itemId', '/stock/missing-barcodes',
  '/barcode/scan', '/barcode/scan-history', '/barcode/print/:itemId', '/barcode/bulk-print', '/barcode/audit-session', '/barcode/audit-summary', '/reports/item/:catalogItemId', '/reports/purchase/:purchaseId', '/reports/item-detail',
  '/settings', '/settings/users', '/settings/business', '/settings/help', '/settings/ai-usage', '/settings/app-health', '/settings/learning', '/settings/owner-dashboard', '/settings/backup', '/assistant', '/settings/credentials', '/settings/connected-ai', '/waiting', '/notifications', '/operations/checklist', '/operations/usage', '/operations/owner-tasks']
const STAFF = ['/assistant', '/notifications', '/settings/help', '/catalog/item/:itemId', '/staff/home', '/staff/stock', '/staff/scan', '/staff/search', '/staff/deliveries', '/staff/tasks', '/staff/tasks-board', '/staff/items', '/staff/low-stock', '/staff/receive', '/staff/receive/:purchaseId', '/staff/stock/changes', '/staff/purchase-history', '/staff/purchase-history/:purchaseId', '/staff/activity', '/staff/settings']
const url = (p: string) => p.replace(/:(\w+)/g, (_, k: string) => ids[k] ?? k)

async function person(browser: Browser, base: string, role: Role, bad: string[]) {
  const { viewport, isMobile, hasTouch } = test.info().project.use
  const ctx = await browser.newContext({ baseURL: base, viewport, isMobile, hasTouch, serviceWorkers: 'block' })
  await ctx.addInitScript((t) => { if (!localStorage.getItem('hx.refresh')) localStorage.setItem('hx.refresh', t); window.print = () => {}; window.open = () => null }, refresh[role])
  const page = await ctx.newPage()
  const at = () => new URL(page.url()).pathname.replace(/[0-9a-f-]{36}/g, '#')
  page.on('pageerror', (e) => bad.push(`${role} ${at()}: ${e.message.slice(0, 160)}`))
  page.on('requestfailed', (r) => { if (/\/v1\//.test(r.url()) && !/ABORTED/.test(r.failure()?.errorText ?? '')) bad.push(`${role} ${at()}: no answer ${r.method()} ${new URL(r.url()).pathname.replace(/[0-9a-f-]{36}/g, '#')} ${r.failure()?.errorText}`) })
  page.on('response', (r) => { if (r.status() >= 500 && r.status() !== 503) bad.push(`${role} ${at()}: ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname.replace(/[0-9a-f-]{36}/g, '#')}`) })
  return { ctx, page }
}
/** Filled: nothing is loading any more and the words on the page stay the same for half a second. */
async function settled(page: Page) {
  await expect(page.locator('main, [data-testid$="-page"], [role=dialog]').first()).toBeVisible({ timeout: 20_000 })
  let last = '', same = 0
  for (const end = Date.now() + 12_000; same < 2 && Date.now() < end; await page.waitForTimeout(250)) {
    const [text, busy] = await page.evaluate(() => [document.body.innerText, !!document.querySelector('.animate-pulse, [aria-busy=true]')] as const).catch(() => ['', true] as const)
    same = !busy && text === last && text.length > 30 ? same + 1 : 0
    last = text
  }
  if (same < 2) throw new Error('never finished loading')
}
async function look(page: Page, who: string, path: string, bad: string[]) {
  const wrong = page.getByText(/^404$|[Ss]omething went wrong|[Cc]ould not load|\bNaN\b|\bundefined\b|\[object Object\]|Invalid Date/).filter({ visible: true })
  const shown = (await wrong.allInnerTexts()).find((t) => t.trim()) // a closed help step has no words on the screen
  if (shown) bad.push(`${who} ${path}: shows "${shown.slice(0, 90)}"`)
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  if (over > 0) bad.push(`${who} ${path}: ${over}px too wide`)
}

for (const role of ['owner', 'admin', 'manager', 'staff'] as Role[]) {
  test(`${role}: every page opens clean`, async ({ browser, baseURL }) => {
    test.setTimeout(240_000)
    const bad: string[] = []
    const all = role === 'staff' ? [...STAFF, '/home', '/reports', '/settings/users', '/settings/credentials', '/settings/app-health', '/supplier/:supplierId'] : OWNER
    {
      const { ctx, page } = await person(browser, baseURL!, role, bad)
      for (const path of all) {
        await page.goto(url(path))
        await settled(page).catch(() => bad.push(`${role} ${path}: never finished loading`))
        await look(page, role, path, bad)
        const price = role === 'staff' && (await page.locator('main').getByText(/₹\s?\d/).allInnerTexts()).find((t) => t.trim()) // the closed "About this software" names what the app costs
        if (price) bad.push(`staff ${path}: shows "${price.slice(0, 90)}"`)
        if (role === 'staff' && /^\/(home|reports|settings\/(users|credentials|app-health)|supplier)/.test(path) && new URL(page.url()).pathname === url(path)) bad.push(`staff may open ${path}`)
      }
      await ctx.close()
    }
    expect(bad).toEqual([])
  })
}

const WORDS = ['   ', '-5', '0', '99999999999999999999', '0.0001', '<img src=x onerror=alert(1)>', 'അരി 🍚 പഞ്ചസാര', 'x'.repeat(300), "'; DROP TABLE items;--"]
const FORMS = ['/purchase/new', '/catalog/item/create', '/catalog/new-category', '/catalog/category/:categoryId/new-subcategory', '/catalog/item/:itemId/edit', '/contacts/supplier/new', '/brokers/quick-create', '/settings/business', '/stock/opening-setup', '/catalog/setup-reorder-levels', '/purchase/receive/:purchaseId', '/operations/owner-tasks', '/search', '/stock', '/assistant', '/settings/ai-usage', '/settings/credentials']

/** Each size takes a third of the words and of the pages, so the three runs together cover everything. */
const mine = <T,>(all: T[]) => { const k = ['phone', 'tablet', 'desktop'].indexOf(test.info().project.name); return all.filter((_, i) => i % 3 === k) }

test('every field takes strange words without breaking', async ({ browser, baseURL }) => {
  test.setTimeout(400_000)
  const bad: string[] = [], { ctx, page } = await person(browser, baseURL!, 'owner', bad)
  const filled: Record<string, number> = {}
  page.on('dialog', (d) => { if (d.type() === 'alert') bad.push(`${page.url()}: a script ran`); void d.accept().catch(() => {}) })
  for (const path of FORMS) {
    for (const words of mine(WORDS)) {
      await page.goto(url(path))
      await settled(page)
      const boxes = page.locator('input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden]):not([type=date]):not([type=password]):visible, textarea:visible')
      for (let i = 0, n = Math.min(12, await boxes.count()); i < n; i++) await boxes.nth(i).fill(await boxes.nth(i).getAttribute('type', { timeout: 1000 }).catch(() => '') === 'number' ? words.replace(/[^\d.-]/g, '') || '1' : words, { timeout: 1000 }).then(() => { filled[path] = (filled[path] ?? 0) + 1 }).catch(() => {})
      await page.keyboard.press('Escape')
      const save = page.getByRole('button', { name: /^(save|create|add|next|continue|receive|test)\b/i }).last()
      if (await save.count()) { await save.click({ timeout: 1000 }).catch(() => {}); await page.waitForTimeout(250) }
      await look(page, `"${words.slice(0, 12)}"`, path, bad)
    }
  }
  await ctx.close()
  expect(FORMS.filter((f) => !filled[f]), 'forms where nothing could be typed').toEqual([])
  expect([...new Set(bad)]).toEqual([])
})

test('every button of every page can be pressed', async ({ browser, baseURL }) => {
  test.skip(!process.env.MONKEY, 'slow: set MONKEY=1')
  test.setTimeout(1_500_000)
  const role = (process.env.MONKEY === '1' ? 'owner' : process.env.MONKEY) as Role, bad: string[] = [], { ctx, page } = await person(browser, baseURL!, role, bad)
  page.on('dialog', (d) => void d.dismiss().catch(() => {}))
  let pressed = 0
  for (const path of mine(role === 'staff' ? STAFF : OWNER)) {
    const open = async () => { await page.goto(url(path)); await settled(page).catch(() => {}) }
    const all = page.locator('main button:visible, main [role=tab]:visible, main summary:visible, header button:visible')
    const read = () => all.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 60))).catch(() => [] as string[])
    await open()
    const names = await read(), start = page.url(), seen = new Set<string>()
    let fresh = true
    for (let i = 0; i < names.length && seen.size < 25; i++) {
      const name = names[i]!, kind = name.replace(/\d+/g, '#')
      if (seen.has(kind) || /sign out|log out|wipe|delete my|block|download|backup/i.test(name)) continue
      seen.add(kind)
      if (!fresh) await open()
      const before = bad.length
      await all.nth(i).click({ timeout: 1500 }).catch(() => {})
      pressed++
      await page.waitForTimeout(250)
      await look(page, `after "${name}"`, path, bad)
      for (let k = before; k < bad.length; k++) if (!bad[k]!.includes('after "')) bad[k] += ` (after "${name}" on ${path})`
      fresh = page.url() === start && !(await page.locator('[role=dialog]:visible').count()) && (await read()).join() === names.join()
    }
  }
  await ctx.close()
  console.log(`${role}: pressed ${pressed}`)
  expect(pressed, 'too few buttons were found').toBeGreaterThan(role === 'staff' ? 15 : 80)
  expect([...new Set(bad)]).toEqual([])
})
