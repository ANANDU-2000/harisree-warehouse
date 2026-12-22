import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { createPurchase, createSupplierAndItem, getPurchase, seed, verifyShortDelivery, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => {
  s = await seed()
})

async function asOwner(page: Page) {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
}
const uniq = (p: string) => `${p} ${Math.random().toString(36).slice(2, 7)}`.toUpperCase()
const rowOf = (page: Page, id: string) => page.locator(`[data-purchase-id="${id}"]`)

async function openList(page: Page, supplier?: string) {
  await asOwner(page)
  await page.goto('/purchase')
  await expect(page.getByRole('heading', { name: 'Purchases' })).toBeVisible()
  if (supplier) await page.getByPlaceholder('Search supplier, ID, items…').fill(supplier)
}

test('list shows seeded purchases, metrics and fuzzy search', async ({ page }) => {
  const supplier = uniq('Ravi Traders')
  const ref = await createSupplierAndItem(s, supplier)
  const p = await createPurchase(s, ref, { qty: 10 })
  await createPurchase(s, await createSupplierAndItem(s, uniq('Other Traders')))
  await openList(page)
  await expect(page.getByTestId('history-metrics')).toContainText(/\d+ bills?/)
  await page.getByPlaceholder('Search supplier, ID, items…').fill(supplier.slice(0, -1))
  const row = rowOf(page, p.id)
  await expect(row).toBeVisible()
  await expect(row).toContainText(supplier)
  await expect(row).toContainText(p.human_id)
  await expect(row).toContainText('₹27,500')
  await expect(row).toContainText('1 item')
  await expect(row).toContainText('UNPAID')
  await expect(row).toContainText('Pending delivery')
  await expect(page.getByTestId('history-count')).toHaveText(/^1 of \d+$/)
  await page.getByPlaceholder('Search supplier, ID, items…').fill('zzqx no such supplier 999')
  await expect(page.getByText('Filters hide all purchases')).toBeVisible()
  await page.getByRole('button', { name: 'Clear search & filters' }).click()
  await expect(rowOf(page, p.id)).toBeVisible()
})

test('primary chips drive the route and the API status filter', async ({ page }) => {
  await openList(page)
  await page.getByRole('button', { name: 'Paid', exact: true }).click()
  await expect(page).toHaveURL(/\/purchase\?filter=paid$/)
  await expect(page.getByRole('button', { name: 'Paid', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Undelivered' }).click()
  await expect(page).toHaveURL(/filter=pending_delivery/)
  await expect(page.getByRole('button', { name: 'Longest wait' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect(page).toHaveURL(/\/purchase$/)
})

test('?filter=overdue shows the secondary status chip and only overdue bills', async ({ page }) => {
  const supplier = uniq('Late Supplier')
  const ref = await createSupplierAndItem(s, supplier)
  const late = await createPurchase(s, ref, { ageDays: 10, paymentDays: 2 })
  const fresh = await createPurchase(s, ref)
  expect(late.derived_status).toBe('overdue')
  await asOwner(page)
  await page.goto('/purchase?filter=overdue')
  await expect(page.getByRole('button', { name: 'Status: overdue · Clear' })).toBeVisible()
  await page.getByPlaceholder('Search supplier, ID, items…').fill(supplier)
  await expect(rowOf(page, late.id)).toBeVisible()
  await expect(rowOf(page, late.id)).toContainText(/\d+d over/)
  await expect(rowOf(page, fresh.id)).toHaveCount(0)
  await page.getByRole('button', { name: 'Status: overdue · Clear' }).click()
  await expect(page).toHaveURL(/\/purchase$/)
  await expect(rowOf(page, fresh.id)).toBeVisible()
})

test('PAY marks the purchase paid on the server', async ({ page }) => {
  const supplier = uniq('Pay Supplier')
  const ref = await createSupplierAndItem(s, supplier)
  const p = await createPurchase(s, ref)
  await openList(page, supplier)
  await rowOf(page, p.id).getByRole('button', { name: 'PAY', exact: true }).click()
  await expect(page.getByText('Marked as paid ✓')).toBeVisible()
  await expect(rowOf(page, p.id)).toContainText('PAID')
  await expect(rowOf(page, p.id).getByRole('button', { name: 'PAY', exact: true })).toHaveCount(0)
  expect((await getPurchase(s, p.id)).derived_status).toBe('paid')
})

test('COMMIT STOCK on a verified delivery adds stock', async ({ page }) => {
  const supplier = uniq('Commit Supplier')
  const ref = await createSupplierAndItem(s, supplier)
  const p = await createPurchase(s, ref)
  expect((await verifyShortDelivery(s, p.id)).delivery_status).toBe('partial')
  await openList(page, supplier)
  await expect(rowOf(page, p.id)).toContainText('Partial delivery')
  await rowOf(page, p.id).getByRole('button', { name: 'COMMIT STOCK', exact: true }).click()
  await expect(page.getByText('Stock added to warehouse')).toBeVisible()
  await expect(rowOf(page, p.id)).toContainText('Stock added')
  expect((await getPurchase(s, p.id)).delivery_status).toBe('stock_committed')
})

test('row Share exports the purchase PDF', async ({ page }) => {
  const supplier = uniq('Share Supplier')
  const p = await createPurchase(s, await createSupplierAndItem(s, supplier))
  // No OS share sheet in tests: exercise the download fallback (pdf_actions.dart savePdfBytes path).
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'share', { value: undefined, configurable: true }))
  await openList(page, supplier)
  await rowOf(page, p.id).getByRole('button', { name: 'Row actions' }).click()
  const dl = page.waitForEvent('download')
  await rowOf(page, p.id).getByRole('button', { name: 'Share', exact: true }).click()

  expect((await dl).suggestedFilename()).toMatch(/^PO_SHARE_SUPPLIER_.*\.pdf$/)
})

test('row actions: delete asks first, then removes on the server', async ({ page }) => {
  const supplier = uniq('Delete Supplier')
  const ref = await createSupplierAndItem(s, supplier)
  const p = await createPurchase(s, ref)
  await openList(page, supplier)
  await rowOf(page, p.id).getByRole('button', { name: 'Row actions' }).click()
  await rowOf(page, p.id).getByRole('button', { name: 'Del', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Delete purchase?' })).toBeVisible()
  await expect(page.getByText(`Remove ${p.human_id}?`)).toBeVisible()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('Deleted', { exact: true })).toBeVisible()
  await expect(rowOf(page, p.id)).toHaveCount(0)
  const after = await getPurchase(s, p.id).catch((e: Error) => e)
  expect(after instanceof Error ? after.message : after.status).toMatch(/404|deleted/)
})

test('multi-select: long-press, select all, export, cancel', async ({ page }) => {
  const supplier = uniq('Select Supplier')
  const ref = await createSupplierAndItem(s, supplier)
  const a = await createPurchase(s, ref)
  const b = await createPurchase(s, ref)
  await openList(page, supplier)
  await expect(page.getByTestId('purchase-row')).toHaveCount(2)
  await rowOf(page, a.id).getByRole('button', { name: new RegExp(a.human_id) }).click({ button: 'right' })
  await expect(page.getByText('1 selected')).toBeVisible()
  await page.getByRole('button', { name: 'Select all (filtered list)' }).click()
  await expect(page.getByText('2 selected')).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export selected CSV' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('purchases.csv')
  const csv = (await import('node:fs')).readFileSync((await file.path())!, 'utf-8').trim().split('\n')
  expect(csv).toHaveLength(3)
  expect(csv[0]).toBe('human_id,purchase_date,supplier,total_inr,remaining_inr,status')
  for (const p of [a, b]) expect(csv.filter((l) => l.startsWith(`${p.human_id},`) && l.includes(supplier))).toHaveLength(1)
  await expect(page.getByText('Exported 2 purchases')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('heading', { name: 'Purchases' })).toBeVisible()
})

test('period sheet and filters sheet', async ({ page }, info) => {
  await openList(page)
  if (info.project.name === 'phone') {
    await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Change period' }).click()
  } else {
    await page.getByRole('button', { name: 'Filter by period' }).click()
  }
  await expect(page.getByText('Affects Purchases + Reports totals')).toBeVisible()
  await page.getByRole('button', { name: 'Today' }).click()
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  await expect(page.getByText(`${today} → ${today}`)).toBeVisible()
  await page.getByRole('button', { name: 'More filters' }).click()
  await page.getByLabel('Supplier name contains').fill('zz-none')
  await page.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByTestId('adv-badge')).toBeVisible()
  await page.getByRole('button', { name: 'Clear advanced filters' }).click()
  await expect(page.getByTestId('adv-badge')).toHaveCount(0)
})

test('tap opens detail (phone/tablet) or the side pane (desktop)', async ({ page }, info) => {
  const supplier = uniq('Detail Supplier')
  const ref = await createSupplierAndItem(s, supplier)
  const p = await createPurchase(s, ref, { qty: 10 })
  await openList(page, supplier)
  await rowOf(page, p.id).getByRole('button', { name: new RegExp(p.human_id) }).click()
  if (info.project.name === 'desktop') {
    await expect(page).toHaveURL(/\/purchase$/)
  } else {
    await expect(page).toHaveURL(new RegExp(`/purchase/detail/${p.id}$`))
  }
  await expect(page.getByTestId('purchase-detail')).toContainText(supplier)
  await expect(page.getByTestId('purchase-detail')).toContainText('₹27,500.00')
})
