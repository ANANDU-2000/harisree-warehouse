import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let supplier: string
test.beforeAll(async () => {
  s = await seed() // fresh business: dashboard numbers are exact
  supplier = `HOME TRADERS ${Math.random().toString(36).slice(2, 6).toUpperCase()}`
  const ref = await createSupplierAndItem(s, supplier, `HOMEITEM ${Math.random().toString(36).slice(2, 6).toUpperCase()} 50KG`)
  await createPurchase(s, ref, { qty: 10 }) // 10 bags · 500 kg · ₹27,500
  await createPurchase(s, ref, { qty: 4 }) // 4 bags · 200 kg · ₹11,000
  await createPurchase(s, ref, { qty: 2, ageDays: 40 }) // outside rolling 30-day month
})

async function openHome(page: Page) {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/home')
  await expect(page.getByTestId('home-page')).toBeVisible()
  await expect(page.getByTestId('home-kpis')).toBeVisible()
}
const kpi = (page: Page, label: string) => page.getByTestId(`kpi-${label}`).getByTestId('kpi-value')
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

test('month dashboard matches home-overview: KPIs, totals, units, chips', async ({ page }) => {
  const now = new Date()
  const from = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29))
  const ov = await call<{ summary: { deals: number; pending_delivery_count: number } }>(
    `/v1/businesses/${s.businessId}/reports/home-overview?from=${from}&to=${ymd(now)}&compact=true&shell_bundle=true`, { token: s.owner.access })
  expect(ov.summary.deals).toBe(2)
  await openHome(page)
  await expect(page.getByRole('button', { name: 'Month', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(kpi(page, 'Purchases')).toHaveText('2')
  await expect(page.getByTestId('kpi-Purchases')).toContainText('Month')
  await expect(kpi(page, 'Pending delivery')).toHaveText('2') // all dates; the 40-day bill is 'stale', not pending
  await expect(page.getByTestId('home-pipeline')).toContainText('1 stale, over 30 days — cancel or close')
  const cc = page.getByTestId('home-control-center')
  await expect(cc).toContainText('Purchases (Month)')
  await expect(page.getByTestId('home-total-purchase')).toHaveText('₹38,500')
  await expect(page.getByTestId('home-units')).toHaveText('14 bags · 700 KG')
  await expect(cc).toContainText('1 suppliers')
  await expect(cc).toContainText('2 bills total')
  await expect(page.getByTestId('home-status-bar')).toContainText('Live')
  await expect(page.getByTestId('home-activity')).toContainText('Recent activity (month)')
  await expect(page.getByTestId('home-activity')).toContainText('Purchase bill added')
  await expect(page.getByTestId('home-activity')).toContainText(supplier)
  await page.getByTestId('home-alert-chips').getByRole('button', { name: 'Pending delivery · 2' }).click()
  await expect(page).toHaveURL(/\/purchase\?filter=pending_delivery$/)
})

test('period chips refetch: today / year / all time', async ({ page }) => {
  await openHome(page)
  await page.getByRole('button', { name: 'Today', exact: true }).click()
  await expect(kpi(page, 'Purchases')).toHaveText('2')
  await expect(page.getByTestId('kpi-Purchases')).toContainText('Today')
  await page.getByRole('button', { name: 'All time', exact: true }).click()
  await expect(kpi(page, 'Purchases')).toHaveText('3')
  await expect(page.getByTestId('home-total-purchase')).toHaveText('₹44,000')
  await expect(page.getByTestId('home-activity')).toContainText('Recent activity (all time)')
})

test('custom range covers only the older bill', async ({ page }) => {
  await openHome(page)
  await page.getByRole('button', { name: 'Custom', exact: true }).click()
  const d = new Date(); d.setDate(d.getDate() - 40)
  await page.getByLabel('From', { exact: true }).fill(ymd(d))
  await page.getByLabel('To', { exact: true }).fill(ymd(d))
  await page.getByRole('button', { name: 'Apply' }).click()
  await expect(kpi(page, 'Purchases')).toHaveText('1')
  await expect(page.getByTestId('home-total-purchase')).toHaveText('₹5,500')
})

test('stock status sheet and pipeline card', async ({ page }) => {
  await openHome(page)
  await page.getByTestId('home-status-bar').getByRole('button').first().click()
  const sheet = page.getByTestId('home-stock-status')
  await expect(sheet).toContainText('Need attention = below reorder + out of stock')
  const ov = await call<{ home_operational: { warehouse_alerts: { pending_deliveries: number }; delivery_pipeline: Record<string, number> } }>(
    `/v1/businesses/${s.businessId}/reports/home-overview?from=2026-01-01&to=2026-12-31&compact=true&shell_bundle=true`, { token: s.owner.access })
  const p = ov.home_operational.delivery_pipeline
  const pipe = ['pending', 'dispatched', 'in_transit', 'arrived', 'staff_verifying', 'staff_verified', 'partial'].reduce((a, k) => a + (p[k] ?? 0), 0)
  await expect(sheet.getByRole('button', { name: /Pending delivery/ })).toContainText(String(Math.max(pipe, ov.home_operational.warehouse_alerts.pending_deliveries)))
  await expect(sheet.getByRole('button', { name: /Staff reorder requests/ })).toContainText('0')
})

test('resume purchase draft banner opens the wizard with the draft', async ({ page }) => {
  await page.addInitScript(([bid, sup]) => {
    localStorage.setItem(`draft_trade_purchase_v1_${bid}`, JSON.stringify({
      supplierId: 'x', supplierName: sup, lines: [], draftWizardMeta: { savedAt: new Date().toISOString() },
    }))
  }, [s.businessId, 'Draft Supplier'] as const)
  await openHome(page)
  const banner = page.getByTestId('home-resume-draft')
  await expect(banner).toContainText('Resume purchase draft')
  await expect(banner).toContainText(/Saved \w{3} \d+ · \d+:\d{2} (AM|PM)/)
  await banner.click()
  await expect(page).toHaveURL(/\/purchase\/new\?resumeDraft=true/)
})
