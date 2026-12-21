import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let supplier: string
let item: string
let delivered: { id: string; human_id: string }
test.beforeAll(async () => {
  s = await seed() // fresh business: the feed is exact
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  supplier = `ACT TRADERS ${tag}`
  item = `ACTITEM ${tag} 50KG`
  const ref = await createSupplierAndItem(s, supplier, item)
  await createPurchase(s, ref, { qty: 3 }) // stays pending → "Purchase bill added"
  delivered = await createPurchase(s, ref, { qty: 10 })
  const b = `/v1/businesses/${s.businessId}/trade-purchases/${delivered.id}`
  const p = await call<{ lines: { id: string; qty: string }[] }>(b, { token: s.owner.access })
  await call(`${b}/dispatch`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${b}/arrive`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${b}/verify`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ lines: p.lines.map((l) => ({ line_id: l.id, received_qty: l.qty })) }) })
  const st = await call<{ status: string; delivery_status?: string }>(b, { token: s.owner.access })
  if (st.delivery_status !== 'stock_committed') await call(`${b}/commit-stock`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`/v1/businesses/${s.businessId}/stock/${ref.itemId}/physical-update`, {
    method: 'POST', token: s.owner.access, body: JSON.stringify({ counted_qty: '8', adjustment_type: 'correction', reason: 'e2e recount' }),
  })
})

async function open(page: Page, path: string) {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(path)
}

test('full page merges purchases, delivery commit and stock correction from the live API', async ({ page }) => {
  const audits = await call<{ reason: string | null; adjustment_type: string }[]>(`/v1/businesses/${s.businessId}/stock/audit/recent?limit=250`, { token: s.owner.access })
  expect(audits.some((a) => a.reason === `Purchase received (${delivered.human_id})`)).toBe(true)
  await open(page, '/home/activity')
  const root = page.getByTestId('home-activity-page')
  await expect(root.getByRole('heading', { name: 'Warehouse activity' })).toBeVisible()
  await expect(root).toContainText('Applies to purchase center and warehouse activity')
  await expect(root).toContainText('Recent activity (month)')
  await expect(page.getByTestId('activity-count')).toHaveText('3 events in period')
  const rows = page.getByTestId('activity-row')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText('Stock corrected')
  await expect(rows.nth(0)).toContainText(item)
  await expect(rows.nth(0)).toContainText('2 BAG')
  const del = rows.filter({ hasText: delivered.human_id })
  await expect(del).toContainText('10 BAG') // list rows carry no lines (Dart includeLines=false), so units come from the commit audit
  await expect(del).toContainText('QA Owner') // verified by, from the audit row
  await expect(del).toContainText('₹27,500')
  await expect(rows.filter({ hasText: 'Purchase bill added' })).toContainText(supplier)

  await del.click()
  const sheet = page.getByTestId('activity-detail')
  await expect(sheet).toContainText('Supplier')
  await expect(sheet).toContainText('Verified by')
  await page.getByRole('button', { name: 'Open full record' }).click()
  await expect(page).toHaveURL(new RegExp(`/purchase/detail/${delivered.id}$`))
})

test('period change refetches; empty state; home card shows the same feed', async ({ page }) => {
  await open(page, '/home')
  const card = page.getByTestId('home-activity')
  await expect(card.getByTestId('activity-row')).toHaveCount(3)
  await expect(card.getByTestId('activity-row').first()).toContainText('Stock corrected')
  await card.getByRole('button', { name: 'View all' }).click()
  await expect(page).toHaveURL(/\/home\/activity$/)
  await page.getByRole('button', { name: 'Custom', exact: true }).click()
  const d = new Date(); d.setDate(d.getDate() - 60)
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  await page.getByLabel('From', { exact: true }).fill(ymd)
  await page.getByLabel('To', { exact: true }).fill(ymd)
  await page.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByTestId('activity-empty')).toContainText('No activity in this period')
  await page.getByRole('button', { name: 'Today', exact: true }).click()
  await expect(page.getByTestId('activity-count')).toHaveText('3 events in period')
})
