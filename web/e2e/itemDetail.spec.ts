import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let tag: string
let ref: { supplierId: string; itemId: string; itemName: string }
let pid: string
let human: string
const b = () => `/v1/businesses/${s.businessId}`

test.beforeAll(async () => {
  s = await seed()
  tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  ref = await createSupplierAndItem(s, `ITEM TRADERS ${tag}`, `MOONG ${tag} 50KG`)
  const p = await createPurchase(s, ref, { qty: 10 })
  pid = p.id
  human = p.human_id
  const pb = `${b()}/trade-purchases/${p.id}`
  const full = await call<{ lines: { id: string; qty: string }[] }>(pb, { token: s.owner.access })
  await call(`${pb}/dispatch`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${pb}/arrive`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${pb}/verify`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ lines: full.lines.map((l) => ({ line_id: l.id, received_qty: l.qty })) }) })
  const st = await call<{ delivery_status?: string }>(pb, { token: s.owner.access })
  if (st.delivery_status !== 'stock_committed') await call(`${pb}/commit-stock`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${b()}/stock/${ref.itemId}/physical-update`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ counted_qty: '8', adjustment_type: 'verification', reason: 'e2e floor count' }) })
})

const go = async (page: Page, path: string, token = s.owner.refresh) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), token)
  await page.goto(path)
}

test('overview matches the live stock detail and sets the reorder level', async ({ page }) => {
  await go(page, `/catalog/item/${ref.itemId}`)
  await expect(page.getByTestId('item-detail-title')).toHaveText(ref.itemName)
  const live = await call<{ current_stock: string; physical_stock_qty: string; physical_stock_difference_qty: string }>(`${b()}/stock/${ref.itemId}`, { token: s.owner.access })
  const sys = Math.round(Number(live.current_stock)), phys = Math.round(Number(live.physical_stock_qty))
  const summary = page.getByTestId('item-summary')
  await expect(summary).toBeVisible()
  await expect(page.getByTestId('stock-metric-strip')).toContainText(String(sys))
  await expect(page.getByTestId('stock-metric-strip')).toContainText(String(phys))
  await expect(page.getByTestId('item-status-chip')).toHaveText(/MISMATCH|PENDING VERIFICATION|HEALTHY|LOW STOCK/)
  await expect(page.getByTestId('item-diff-label')).toContainText(/missing|extra|No difference|Verify needed/)
  await expect(page.getByTestId('item-verify-log')).toContainText('Last counted')
  await expect(page.getByTestId('item-reorder-level')).toHaveText('Not set')

  await summary.getByRole('button', { name: 'Set', exact: true }).click()
  await page.getByLabel('Reorder quantity').fill('3')
  await page.getByRole('button', { name: 'SAVE REORDER LEVEL' }).click()
  await expect(page.getByTestId('item-reorder-level')).toContainText('3')
  const after = await call<{ reorder_level: string }>(`${b()}/stock/${ref.itemId}`, { token: s.owner.access })
  expect(Number(after.reorder_level)).toBe(3)
  await expect(page.getByTestId('item-analytics')).toBeVisible()
})

test('purchases tab shows ledger, purchase history totals and supplier intelligence', async ({ page }) => {
  await go(page, `/catalog/item/${ref.itemId}?tab=purchases`)
  await expect(page.getByTestId('item-tab-purchases')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('item-ledger-row').first()).toBeVisible()
  const card = page.getByTestId('item-purchase-card')
  await expect(card).toHaveCount(1)
  await expect(card).toContainText(`ITEM TRADERS ${tag}`)
  await expect(card).toContainText(human)
  await expect(card).toContainText('₹27,500')
  await expect(page.getByTestId('item-purchase-totals')).toContainText('1 bill(s) · Bought Bags')
  await expect(page.getByTestId('item-purchase-totals')).toContainText('In system stock (committed)')
  await expect(page.getByTestId('item-supplier-row')).toContainText('1 bills')
  await expect(page.getByTestId('item-cheapest')).toContainText(`ITEM TRADERS ${tag} • ₹`)
  await card.click()
  await expect(page).toHaveURL(new RegExp(`/purchase/detail/${pid}`))
})

test('activity tab lists stock history and filters the timeline', async ({ page }) => {
  await go(page, `/catalog/item/${ref.itemId}?tab=history`)
  await expect(page.getByTestId('item-tab-activity')).toHaveAttribute('aria-selected', 'true')
  const rows = page.getByTestId('item-history-row')
  await expect(rows.first()).toBeVisible()
  await expect(page.getByTestId('item-stock-history')).toContainText('Floor 8')
  await page.getByTestId('item-stock-history').getByRole('button', { name: 'Physical', exact: true }).click()
  await expect(rows.first()).toContainText('Floor')
  await page.getByLabel('Search movements').fill('zzz-none')
  await expect(page.getByTestId('item-timeline')).toContainText('No movements match')
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.getByTestId('item-timeline-row').first()).toBeVisible()
})

test('physical count from the item page updates the live stock', async ({ page }) => {
  await go(page, `/catalog/item/${ref.itemId}`)
  await page.getByRole('button', { name: /^Physical( count)?$/ }).click()
  const sheet = page.getByTestId('stock-update-sheet')
  await expect(sheet).toBeVisible()
  await sheet.getByLabel('Floor remaining (Physical)').fill('6')
  await sheet.getByRole('button', { name: 'SAVE PHYSICAL COUNT' }).click()
  await expect.poll(async () => (await call<{ counted_qty: string }[]>(`${b()}/stock/physical-counts/by-item/${ref.itemId}?limit=5`, { token: s.owner.access })).map((r) => Math.round(Number(r.counted_qty)))).toContain(6)
  await page.getByTestId('item-tab-activity').click()
  await expect(page.getByTestId('item-stock-history')).toContainText('Floor 6')
})

test('staff sees Overview and Activity only, no quick actions or financials', async ({ page }) => {
  await go(page, `/catalog/item/${ref.itemId}`, s.staff.refresh)
  await expect(page.getByTestId('item-detail-title')).toHaveText(ref.itemName)
  await expect(page.getByTestId('item-tab-purchases')).toHaveCount(0)
  await expect(page.getByTestId('item-tab-activity')).toBeVisible()
  await expect(page.getByTestId('item-quick-actions')).toHaveCount(0)
  await expect(page.getByTestId('item-analytics')).toHaveCount(0)
})
