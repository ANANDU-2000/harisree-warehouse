import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, getPurchase, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => {
  s = await seed()
})

const uniq = (p: string) => `${p} ${Math.random().toString(36).slice(2, 7)}`.toUpperCase()
async function open(page: Page, who: 'owner' | 'staff', id: string) {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s[who].refresh)
  await page.goto(`/purchase/detail/${id}`)
  await expect(page.getByTestId('purchase-detail')).toBeVisible()
}
const b = (id: string) => `/v1/businesses/${s.businessId}/trade-purchases/${id}`
const banner = (page: Page) => page.getByTestId('delivery-banner')

test('owner sees header, totals, lines, trail and charges', async ({ page }) => {
  const supplier = uniq('Header Traders')
  const p = await createPurchase(s, await createSupplierAndItem(s, supplier), { qty: 10, paymentDays: 15 })
  await open(page, 'owner', p.id)
  const d = page.getByTestId('purchase-detail')
  await expect(page.getByRole('heading', { name: p.human_id })).toBeVisible()
  await expect(d).toContainText(supplier)
  await expect(d).toContainText('Payment terms: 15 days')
  await expect(d).toContainText(/Due in 1[45]d/)
  await expect(page.getByTestId('summary-strip')).toContainText('₹27,500')
  await expect(page.getByTestId('summary-strip')).toContainText('500 KG')
  await expect(page.getByTestId('detail-line')).toContainText('SUGAR 50KG')
  await expect(page.getByTestId('detail-line')).toContainText('P: ₹2,750.00/bag')
  await expect(page.getByTestId('detail-line')).toContainText('₹27,500.00')
  await expect(banner(page)).toContainText('Dispatch delivery')
  await expect(page.getByTestId('delivery-trail')).toBeVisible()
  await page.getByRole('button', { name: /Charges & balance/ }).click()
  await expect(page.getByTestId('charges-balance')).toContainText('₹27,500.00')
  await expect(page.getByRole('button', { name: 'Mark as Paid' })).toBeVisible()
})

test('owner dispatch → verify short → commit → revert, checked on the server', async ({ page }) => {
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Flow Traders')), { qty: 10 })
  await open(page, 'owner', p.id)
  await banner(page).getByRole('button', { name: 'Mark dispatched' }).click()
  await page.getByLabel('Truck number (optional)').fill('KL07AB1234')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Marked as dispatched')).toBeVisible()
  await expect(banner(page)).toContainText('Truck KL07AB1234')
  expect((await getPurchase(s, p.id)).delivery_status).toMatch(/dispatched|in_transit/)

  await call(`${b(p.id)}/arrive`, { method: 'POST', token: s.owner.access, body: '{}' })
  await page.reload()
  await banner(page).getByRole('button', { name: 'Submit warehouse counts' }).click()
  await page.getByLabel('Received qty').fill('9')
  await page.getByRole('button', { name: 'Submit delivery report' }).click()
  await expect(page.getByText(/Verification saved/)).toBeVisible()
  expect((await getPurchase(s, p.id)).delivery_status).toBe('partial')

  await banner(page).getByRole('button', { name: 'Commit to stock' }).click()
  await expect(page.getByRole('heading', { name: 'Commit stock to warehouse?' })).toBeVisible()
  await page.getByRole('button', { name: 'Commit stock' }).click()
  await expect(page.getByText(/Stock added to warehouse · 1 item/)).toBeVisible()
  await expect(banner(page)).toContainText('Stock added to inventory')
  expect((await getPurchase(s, p.id)).delivery_status).toBe('stock_committed')

  await banner(page).getByRole('button', { name: 'Revert delivery & stock' }).click()
  await page.getByRole('button', { name: 'Revert stock' }).click()
  await expect(page.getByText('Delivery reverted · stock reversed')).toBeVisible()
  expect((await getPurchase(s, p.id)).delivery_status).not.toBe('stock_committed')
})

test('record payment updates the balance on the server', async ({ page }) => {
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Pay Traders')), { qty: 10 })
  await open(page, 'owner', p.id)
  await page.getByRole('button', { name: 'Mark as Paid' }).click()
  await expect(page.getByLabel('Amount paid (total on purchase)')).toHaveValue('27500.00')
  await page.getByLabel('Amount paid (total on purchase)').fill('10000')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Payment saved')).toBeVisible()
  const after = await getPurchase(s, p.id)
  expect(Number(after.paid_amount)).toBe(10000)
  expect(Number(after.remaining)).toBe(17500)
})

test('damage report: report, list, approve', async ({ page }) => {
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Damage Traders')), { qty: 10 })
  await open(page, 'owner', p.id)
  const sec = page.getByTestId('damage-section')
  await sec.getByRole('button', { name: /Damage \/ returns/ }).click()
  await expect(sec).toContainText('No damage reports')
  await sec.getByRole('button', { name: 'Report damage' }).click()
  await expect(page.getByLabel('Item name')).toHaveValue('SUGAR 50KG')
  await page.getByLabel('Quantity').fill('2')
  await page.getByRole('button', { name: 'Short delivery' }).click()
  await page.getByRole('button', { name: 'Submit report' }).click()
  await expect(page.getByText('Damage reported — owner notified')).toBeVisible()
  await sec.getByRole('button', { name: /Damage \/ returns/ }).click()
  await expect(sec).toContainText('Damage / returns (1) · 1 pending')
  await expect(page.getByTestId('damage-row')).toContainText('Short · Qty 2')
  await page.getByTestId('damage-row').getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByTestId('damage-row')).toContainText('Approved')
})

test('delete from the More menu', async ({ page }) => {
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Del Traders')), { qty: 10 })
  await open(page, 'owner', p.id)
  await page.getByTestId('purchase-detail').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Delete purchase' }).click()
  await expect(page.getByText(`Remove ${p.human_id}?`)).toBeVisible()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('Deleted', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/purchase$/)
})

test('unknown purchase shows unavailable and returns to the list', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/purchase/detail/00000000-0000-4000-8000-000000000000')
  await expect(page).toHaveURL(/\/purchase$/)
})

test('staff: no money, can mark arrived', async ({ page }) => {
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Staff Traders')), { qty: 10 })
  await open(page, 'staff', p.id)
  await expect(page.getByTestId('summary-strip')).toHaveCount(0)
  await expect(page.getByTestId('charges-balance')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Mark as Paid' })).toHaveCount(0)
  await expect(page.getByTestId('detail-line')).not.toContainText('₹')
  await banner(page).getByRole('button', { name: 'Mark arrived at warehouse' }).click()
  await expect(page.getByText('Marked arrived at warehouse')).toBeVisible()
  expect((await getPurchase(s, p.id)).delivery_status).toBe('arrived')
})

test('Export PDF downloads a real PDF built from the server purchase', async ({ page }, info) => {
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Pdf Traders')), { qty: 10 })
  await open(page, 'owner', p.id)
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export PDF' }).click()
  const file = await dl
  expect(file.suggestedFilename()).toMatch(/^PO_PDF_TRADERS_[A-Z0-9]+_\d{2}_[A-Z]{3}_\d{4}\.pdf$/)
  const path = info.outputPath('purchase.pdf')
  await file.saveAs(path)
  const head = (await import('node:fs')).readFileSync(path).subarray(0, 5).toString()
  expect(head).toBe('%PDF-')
  await expect(page.getByText('PDF download started')).toBeVisible()
})
