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
const steps = (page: Page) => page.getByTestId('bill-steps')
async function menu(page: Page, item: string) {
  await page.getByTestId('purchase-detail').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

test('owner sees header, totals, lines, trail and charges', async ({ page }) => {
  const supplier = uniq('Header Traders')
  const p = await createPurchase(s, await createSupplierAndItem(s, supplier), { qty: 10, paymentDays: 15 })
  await open(page, 'owner', p.id)
  const d = page.getByTestId('purchase-detail')
  await expect(page.getByRole('heading', { name: p.human_id })).toBeVisible()
  await expect(d).toContainText(supplier)
  await expect(d).toContainText('Pay in 15 days')
  await expect(d).toContainText(/Due in 1[45]d/)
  await expect(page.getByTestId('summary-strip')).toContainText('₹27,500')
  await expect(page.getByTestId('summary-strip')).toContainText('500 KG')
  await expect(page.getByTestId('detail-line')).toContainText('SUGAR 50KG')
  await expect(page.getByTestId('detail-line')).toContainText('₹2,750.00/bag')
  await expect(page.getByTestId('detail-line')).toContainText('₹27,500.00')
  await expect(steps(page)).toContainText('Not received yet.')
  await page.getByTestId('delivery-trail').getByText('History').click()
  await expect(page.getByTestId('delivery-trail')).toContainText('Submitted')
  const charges = page.getByRole('button', { name: /Charges & balance/ })
  if ((await charges.getAttribute('aria-expanded')) === 'false') await charges.click()
  await expect(page.getByTestId('charges-balance')).toContainText('₹27,500.00')
  await expect(steps(page).getByRole('button', { name: 'Receive goods' })).toBeVisible()
})

test('owner: on the way → receive short in one tap → undo, checked on the server', async ({ page }) => {
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Flow Traders')), { qty: 10 })
  await open(page, 'owner', p.id)
  await menu(page, 'Mark on the way')
  await page.getByLabel('Truck number (optional)').fill('KL07AB1234')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Marked on the way')).toBeVisible()
  await expect(steps(page)).toContainText('Truck KL07AB1234')
  expect((await getPurchase(s, p.id)).delivery_status).toMatch(/dispatched|in_transit/)

  await steps(page).getByRole('button', { name: 'Receive goods' }).click()
  await expect(page.getByLabel(/Received/)).toHaveValue('10')
  await page.getByLabel(/Received/).fill('9')
  await expect(page.getByTestId('receive-line')).toContainText('1 short')
  await page.getByRole('button', { name: 'Receive', exact: true }).click()
  await expect(page.getByText('Received. Stock is updated.')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/purchase/detail/${p.id}$`))
  await expect(page.getByTestId('detail-line')).toContainText('Received 9 of 10')
  expect((await getPurchase(s, p.id)).delivery_status).toBe('stock_committed')

  await menu(page, 'Undo receiving')
  await page.getByRole('button', { name: 'Undo receiving' }).click()
  await expect(page.getByText('Receiving undone. Stock is updated.')).toBeVisible()
  await expect(steps(page).getByRole('button', { name: 'Receive goods' })).toBeVisible()
  expect((await getPurchase(s, p.id)).delivery_status).not.toBe('stock_committed')
})

test('record payment updates the balance on the server', async ({ page }) => {
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Pay Traders')), { qty: 10 })
  await open(page, 'owner', p.id)
  await menu(page, 'Record payment')
  await expect(page.getByLabel('Paid now ₹')).toHaveValue('27500.00')
  await page.getByLabel('Paid now ₹').fill('30000')
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled()
  await page.getByLabel('Paid now ₹').fill('10000')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Payment saved')).toBeVisible()
  const after = await getPurchase(s, p.id)
  expect(Number(after.paid_amount)).toBe(10000)
  expect(Number(after.remaining)).toBe(17500)
  // a second payment adds to the first one
  await menu(page, 'Record payment')
  await page.getByLabel('Paid now ₹').fill('2500')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => Number((await getPurchase(s, p.id)).paid_amount)).toBe(12500)
})

test('damage report: report, list, approve', async ({ page }) => {
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Damage Traders')), { qty: 10 })
  await open(page, 'owner', p.id)
  const sec = page.getByTestId('damage-section')
  await sec.getByRole('button', { name: /Damage \/ returns/ }).click()
  await expect(sec).toContainText('No damage reports')
  await sec.getByRole('button', { name: 'Report damage' }).click()
  await expect(page.getByLabel('Item name')).toHaveValue('SUGAR 50KG')
  await page.getByRole('textbox', { name: 'Quantity' }).fill('2')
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
  await menu(page, 'Delete purchase')
  await expect(page.getByText(`${p.human_id} was not received, so stock does not change.`)).toBeVisible()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('Deleted', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/purchase$/)
})

test('unknown purchase shows unavailable and returns to the list', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/purchase/detail/00000000-0000-4000-8000-000000000000')
  await expect(page).toHaveURL(/\/purchase$/)
})

test('staff: no money, one tap from the bill to Receive', async ({ page }) => {
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Staff Traders')), { qty: 10 })
  await open(page, 'staff', p.id)
  await expect(page.getByTestId('summary-strip')).toHaveCount(0)
  await expect(page.getByTestId('charges-balance')).toHaveCount(0)
  await expect(page.getByTestId('purchase-detail').getByRole('button', { name: 'More', exact: true })).toHaveCount(0)
  await expect(page.getByTestId('detail-line')).not.toContainText('₹')
  await steps(page).getByRole('button', { name: 'Receive goods' }).click()
  await expect(page).toHaveURL(new RegExp(`/staff/receive/${p.id}$`))
})

test('Export PDF downloads a real PDF built from the server purchase', async ({ page }, info) => {
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Pdf Traders')), { qty: 10 })
  await open(page, 'owner', p.id)
  const dl = page.waitForEvent('download')
  await menu(page, 'Save PDF')
  const file = await dl
  expect(file.suggestedFilename()).toMatch(/^PO_PDF_TRADERS_[A-Z0-9]+_\d{2}_[A-Z]{3}_\d{4}\.pdf$/)
  const path = info.outputPath('purchase.pdf')
  await file.saveAs(path)
  const head = (await import('node:fs')).readFileSync(path).subarray(0, 5).toString()
  expect(head).toBe('%PDF-')
  await expect(page.getByText('PDF download started')).toBeVisible()
})

test('counted before Receive: the screen asks, and the goods are not added twice', async ({ page }) => {
  const ref = await createSupplierAndItem(s, uniq('Counted Traders'), uniq('Counted Rice') + ' 50KG')
  const p = await createPurchase(s, ref, { qty: 20 })
  await call(`/v1/businesses/${s.businessId}/stock/${ref.itemId}/physical-count`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ counted_qty: 20 }) })
  await open(page, 'owner', p.id)
  await steps(page).getByRole('button', { name: 'Receive goods' }).click()
  const ask = page.getByTestId('receive-questions')
  await expect(ask).toContainText('Were these goods already in the count?')
  await page.getByRole('button', { name: 'Receive', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Answer the question about the count first')
  await ask.getByRole('radio', { name: 'Yes' }).click()
  await page.getByRole('button', { name: 'Receive', exact: true }).click()
  await expect(page.getByText('Received. Stock is updated.')).toBeVisible()
  const it = await call<{ in_hand: string; current_stock: string }>(`/v1/businesses/${s.businessId}/stock/${ref.itemId}`, { token: s.owner.access })
  expect([Number(it.in_hand), Number(it.current_stock)]).toEqual([20, 20])
})
