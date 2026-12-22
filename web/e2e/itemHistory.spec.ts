import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let tag: string
let ref: { supplierId: string; itemId: string; itemName: string }
let p1: { id: string; human_id: string }
let p2: { id: string; human_id: string }
test.beforeAll(async () => {
  s = await seed()
  tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  ref = await createSupplierAndItem(s, `HIST TRADERS ${tag}`, `DAL ${tag} 50KG`)
  p1 = await createPurchase(s, ref, { qty: 12, ageDays: 3 })
  p2 = await createPurchase(s, ref, { qty: 30 })
})

const go = async (page: import('@playwright/test').Page, path: string) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(path)
}

test('item history lists the item purchase lines, searches, and matches the API', async ({ page }) => {
  await go(page, `/catalog/item/${ref.itemId}/purchase-history`)
  await expect(page.getByTestId('item-history')).toBeVisible()
  await expect(page.getByTestId('item-history-name')).toHaveText(ref.itemName)
  const rows = page.getByTestId('item-history-row')
  await expect(rows).toHaveCount(2)
  // newest first: p2 (today) then p1; supplier, qty+kg, amount = qty × 2750
  await expect(rows.first()).toContainText(`HIST TRADERS ${tag}`)
  await expect(rows.first()).toContainText(p2.human_id)
  await expect(rows.first()).toContainText('30 BAGS')
  await expect(rows.first()).toContainText('₹82,500')
  await expect(rows.first()).toContainText('1,500 kg')
  await expect(rows.nth(1)).toContainText('₹33,000')
  const api = await call<{ lines: { qty: string; line_total: string | null }[] }[]>(`/v1/businesses/${s.businessId}/trade-purchases?catalog_item_id=${ref.itemId}&include_lines=true&limit=24`, { token: s.owner.access })
  expect(api.length).toBe(2)

  const box = page.getByLabel('Search item history')
  await box.fill(p1.human_id)
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText(p1.human_id)
  await box.fill('zzz-none')
  await expect(page.getByTestId('item-history-empty')).toContainText('No matching purchases')
  await page.getByRole('button', { name: 'Clear search' }).first().click()
  await expect(rows).toHaveCount(2)
  await rows.first().click()
  await expect(page).toHaveURL(new RegExp(`/purchase/detail/${p2.id}`))
})

test('row context menu deletes a purchase after confirm', async ({ page }) => {
  const x = await createPurchase(s, ref, { qty: 4, ageDays: 9 })
  await go(page, `/catalog/item/${ref.itemId}/purchase-history`)
  const row = page.getByTestId('item-history-row').filter({ hasText: x.human_id })
  await expect(row).toBeVisible()
  await row.click({ button: 'right' })
  await page.getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText(`Remove bill ${x.human_id}?`)).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(row).toHaveCount(0)
  const left = await call<{ id: string }[]>(`/v1/businesses/${s.businessId}/trade-purchases?catalog_item_id=${ref.itemId}&limit=24`, { token: s.owner.access })
  expect(left.some((r) => r.id === x.id)).toBe(false)
})

test('stock routes redirect like app_router.dart', async ({ page }) => {
  await go(page, `/stock/${ref.itemId}/history?name=ABC%20D`)
  await expect(page).toHaveURL(new RegExp(`/catalog/item/${ref.itemId}\\?tab=history&name=ABC%20D`))
  await page.goto('/stock/changes')
  await expect(page).toHaveURL(/\/stock\?tab=changes/)
  await expect(page.getByTestId('stock-changes-tab')).toBeVisible()
  await page.goto('/stock/reorder-suggestions')
  await expect(page).toHaveURL(/\/stock\/reorder$/)
})
