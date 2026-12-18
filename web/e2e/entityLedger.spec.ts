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
  await row.getByRole('button', { name: /LITEM/ }).click()
  await expect(page).toHaveURL(/\/purchase\/detail\//)
})
