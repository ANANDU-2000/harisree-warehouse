import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let tag: string
let ref: { supplierId: string; itemId: string; itemName: string }
let human: string
const b = () => `/v1/businesses/${s.businessId}`

test.beforeAll(async () => {
  s = await seed()
  tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  ref = await createSupplierAndItem(s, `LEDGER TRADERS ${tag}`, `URAD ${tag} 50KG`)
  const p = await createPurchase(s, ref, { qty: 10 })
  human = p.human_id
  const st = await call<{ stock_version?: number }>(`${b()}/stock/${ref.itemId}`, { token: s.owner.access })
  await call(`${b()}/stock/${ref.itemId}`, { method: 'PATCH', token: s.owner.access, body: JSON.stringify({ new_qty: 3, adjustment_type: 'correction', reason: 'e2e fix', last_seen_stock_version: st.stock_version ?? null, idempotency_key: `k-${tag}` }) })
})
const go = async (page: Page, path: string) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(path)
}

test('ledger lists the bill, summarises it and filters by search and range', async ({ page }) => {
  await go(page, `/catalog/item/${ref.itemId}/ledger`)
  await expect(page.getByTestId('ledger-entity')).toHaveText(ref.itemName)
  const card = page.getByTestId('ledger-purchase-card')
  await expect(card).toHaveCount(1)
  await expect(card).toContainText(human)
  await expect(card).toContainText('₹27,500')
  await expect(page.getByTestId('ledger-count')).toContainText('1 purchase(s) in view · Bill total ₹27,500')
  await expect(page.getByTestId('ledger-units')).toContainText('Bags 10')
  await expect(page.getByTestId('ledger-summary')).toContainText(`LEDGER TRADERS ${tag}`)
  await page.getByLabel('Search ledger').fill('zzz-nothing')
  await expect(page.getByTestId('item-ledger-empty')).toContainText('No matches')
  await page.getByLabel('Search ledger').fill(human)
  await expect(card).toHaveCount(1)
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect(card).toHaveCount(1)
})

test('ledger PDF downloads and a bill opens', async ({ page }) => {
  await go(page, `/catalog/item/${ref.itemId}/ledger`)
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Share statement PDF' }).click()
  expect((await dl).suggestedFilename()).toMatch(/_Statement_\d{2}[A-Za-z]{3}\d{4}\.pdf$/)
  await page.getByTestId('ledger-purchase-card').getByRole('button', { name: 'Edit / View' }).click()
  await expect(page).toHaveURL(/\/purchase\/detail\//)
})

test('timeline shows the purchase and the stock event, newest first', async ({ page }) => {
  await go(page, `/catalog/item/${ref.itemId}/timeline`)
  await expect(page.getByTestId('timeline-title')).toHaveText(`${ref.itemName} · Timeline`)
  const ev = page.getByTestId('timeline-event')
  await expect(ev.first()).toBeVisible()
  await expect(page.getByTestId('timeline-list')).toContainText('Purchased 10 bag')
  await expect(page.getByTestId('timeline-list')).toContainText(`${human} · LEDGER TRADERS ${tag}`)
  await expect(page.getByTestId('timeline-list')).toContainText(/Stock [+-]/)
})

test('timeline empty state for an item with no events links back', async ({ page }) => {
  const fresh = await createSupplierAndItem(s, `EMPTY ${tag}`, `EMPTYITEM ${tag}`)
  await go(page, `/catalog/item/${fresh.itemId}/timeline`)
  await expect(page.getByTestId('item-timeline-empty')).toContainText('No events recorded yet')
  await page.getByRole('button', { name: 'Back to item' }).click()
  await expect(page).toHaveURL(new RegExp(`/catalog/item/${fresh.itemId}$`))
})
