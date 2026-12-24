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

test('overview matches the live stock detail and sets the reorder level in place', async ({ page }) => {
  await go(page, `/catalog/item/${ref.itemId}`)
  await expect(page.getByTestId('item-detail-title')).toHaveText(ref.itemName)
  const live = await call<{ current_stock: string; in_hand: string }>(`${b()}/stock/${ref.itemId}`, { token: s.owner.access })
  const card = page.getByTestId('item-stock-card')
  await expect(card.getByTestId('card-in-hand')).toContainText(String(Math.round(Number(live.in_hand))))
  await expect(card.getByTestId('card-system')).toContainText(String(Math.round(Number(live.current_stock))))
  await expect(card.getByTestId('item-status-chip')).toHaveText('In stock')
  await card.getByRole('button', { name: 'Edit Reorder level' }).click()
  await card.getByLabel('Reorder level', { exact: true }).fill('3')
  await card.getByRole('button', { name: 'Save Reorder level' }).click()
  await expect(card.getByTestId('card-reorder')).toContainText('3 BAG')
  const after = await call<{ reorder_level: string }>(`${b()}/stock/${ref.itemId}`, { token: s.owner.access })
  expect(Number(after.reorder_level)).toBe(3)
  await expect(page.getByTestId('item-facts')).toContainText('Barcode')
  await expect(page.getByTestId('item-analytics')).toBeVisible()
  await page.getByRole('button', { name: 'More', exact: true }).first().click()
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Purchase statement PDF' }).click()])
  expect(pdf.suggestedFilename()).toMatch(/_Statement_.*\.pdf$/)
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
  await expect(page.getByTestId('item-stock-history')).toContainText('Physical stock 8')
  await page.getByTestId('item-stock-history').getByRole('button', { name: 'Physical', exact: true }).click()
  await expect(rows.first()).toContainText('Physical stock')
  await page.getByLabel('Search movements').fill('zzz-none')
  await expect(page.getByTestId('item-timeline')).toContainText('No movements match')
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.getByTestId('item-timeline-row').first()).toBeVisible()
})

test('physical count from the item page updates the live stock', async ({ page }) => {
  await go(page, `/catalog/item/${ref.itemId}`)
  const card = page.getByTestId('item-stock-card')
  await card.getByLabel(/Physical stock now/).fill('6')
  await card.getByRole('button', { name: 'Save physical stock' }).click()
  await expect(card.getByTestId('card-in-hand')).toContainText('6')
  await expect.poll(async () => (await call<{ counted_qty: string }[]>(`${b()}/stock/physical-counts/by-item/${ref.itemId}?limit=5`, { token: s.owner.access })).map((r) => Math.round(Number(r.counted_qty)))).toContain(6)
  await page.getByTestId('item-tab-activity').click()
  await expect(page.getByTestId('item-stock-history')).toContainText('Physical stock 6')
})

test('staff sees Overview and Activity only, can count but not edit System', async ({ page }) => {
  await go(page, `/catalog/item/${ref.itemId}`, s.staff.refresh)
  await expect(page.getByTestId('item-detail-title')).toHaveText(ref.itemName)
  await expect(page.getByTestId('item-tab-purchases')).toHaveCount(0)
  await expect(page.getByTestId('item-tab-activity')).toBeVisible()
  const card = page.getByTestId('item-stock-card')
  await expect(card.getByRole('button', { name: 'Save physical stock' })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Add stock' })).toBeVisible()
  await expect(card.getByRole('button', { name: /^Edit (System|Reorder)/ })).toHaveCount(0)
  await expect(page.getByTestId('item-analytics')).toHaveCount(0)
})
