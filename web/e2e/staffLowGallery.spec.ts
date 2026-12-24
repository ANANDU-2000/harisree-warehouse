import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let tag: string
let ref: { supplierId: string; itemId: string; itemName: string }
const bp = () => `/v1/businesses/${s.businessId}`

test.beforeAll(async () => {
  s = await seed()
  tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  ref = await createSupplierAndItem(s, `LOW TRADERS ${tag}`, `MOONG ${tag} 10KG`)
  const p = await createPurchase(s, ref, { qty: 5 })
  const pb = `${bp()}/trade-purchases/${p.id}`
  const full = await call<{ lines: { id: string; qty: string }[] }>(pb, { token: s.owner.access })
  await call(`${pb}/dispatch`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${pb}/arrive`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${pb}/verify`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ lines: full.lines.map((l) => ({ line_id: l.id, received_qty: l.qty })) }) })
  const st = await call<{ delivery_status?: string }>(pb, { token: s.owner.access })
  if (st.delivery_status !== 'stock_committed') await call(`${pb}/commit-stock`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${bp()}/catalog-items/${ref.itemId}`, { method: 'PATCH', token: s.owner.access, body: JSON.stringify({ reorder_level: 100 }) })
})
test.beforeEach(async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.staff.refresh)
})

test('staff item gallery filters, groups and opens an item', async ({ page }) => {
  await page.goto('/staff/items')
  await page.getByLabel('Search items').fill(ref.itemName)
  const item = page.getByTestId('gallery-item').filter({ hasText: ref.itemName })
  await expect(page.getByTestId('gallery-category').first()).toBeVisible()
  await page.getByTestId('gallery-category').first().getByRole('button').first().click()
  await expect(item).toBeVisible()
  await page.getByRole('button', { name: 'Low / out' }).click()
  await expect(item).toBeVisible()
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await item.getByRole('button').first().click()
  await expect(page.getByTestId('item-stock-card').getByLabel(/Physical stock now/)).toBeVisible()
  await page.getByRole('button', { name: 'Item details' }).click()
  await expect(page).toHaveURL(new RegExp(`/catalog/item/${ref.itemId}`))
})

test('staff low stock lists the item and informs the owner', async ({ page }) => {
  await page.goto('/staff/low-stock')
  await page.getByLabel('Search low stock').fill(ref.itemName)
  const row = page.getByTestId('low-row').filter({ hasText: ref.itemName })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: 'Inform' }).click()
  await expect(row.getByRole('button', { name: 'Sent' })).toBeDisabled()
  await row.getByRole('button', { name: ref.itemName }).click()
  await expect(page.getByTestId('card-reorder')).toContainText('100')
})

test('owner low stock shows Order and Out tab excludes in-stock items', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/stock/low-stock')
  await page.getByLabel('Search low stock').fill(ref.itemName)
  const row = page.getByTestId('low-row').filter({ hasText: ref.itemName })
  await expect(row.getByRole('button', { name: 'Order', exact: true })).toBeVisible()
  await page.getByRole('button', { name: /^Out \(/ }).click()
  await expect(row).toHaveCount(0)
})
