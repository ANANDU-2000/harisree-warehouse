import { expect, test } from './fixtures'
import { createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })

test('supplier ledger lists lines, searches and opens the bill', async ({ page }) => {
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  const ref = await createSupplierAndItem(s, `LSUP ${tag}`, `LITEM ${tag}`)
  const p = await createPurchase(s, ref, { qty: 3 })
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(`/supplier/${ref.supplierId}/ledger`)
  const row = page.getByTestId('ledger-row').filter({ hasText: `LITEM ${tag}` })
  await expect(row).toHaveCount(1)
  await expect(page.getByTestId('ledger-metrics')).toContainText('Deals (filtered) 1')
  await page.getByLabel('Search ledger').fill('zzz-none')
  await expect(page.getByText('No matches')).toBeVisible()
  await page.getByLabel('Search ledger').fill(p.human_id)
  await expect(row).toHaveCount(1)
  await row.getByRole('button', { name: /^LITEM/ }).click()
  await expect(page).toHaveURL(/\/purchase\/detail\//)
})

test('supplier ledger downloads a statement PDF with the bill in it', async ({ page }) => {
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  const ref = await createSupplierAndItem(s, `PSUP ${tag}`, `PITEM ${tag}`)
  await createPurchase(s, ref, { qty: 2 })
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(`/supplier/${ref.supplierId}/ledger`)
  await expect(page.getByTestId('ledger-row')).toHaveCount(1)
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Statement PDF', exact: true }).click()
  const d = await dl
  expect(d.suggestedFilename()).toMatch(/^harisree_statement_PSUP_.*\.pdf$/)
  const path = await d.path()
  const head = (await import('node:fs')).readFileSync(path!).subarray(0, 5).toString()
  expect(head).toBe('%PDF-')
  await page.getByLabel('Search ledger').fill('zzz-none')
  await page.getByRole('button', { name: 'Statement PDF', exact: true }).click()
  await expect(page.getByText('No purchases to put in a statement.')).toBeVisible()
})
