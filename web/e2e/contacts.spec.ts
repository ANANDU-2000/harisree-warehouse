import { expect, test } from './fixtures'
import { createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let tag: string

test.beforeAll(async () => { s = await seed(); tag = Math.random().toString(36).slice(2, 6).toUpperCase() })

test('owner adds, searches, edits and deletes a supplier', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/contacts')
  await page.getByRole('button', { name: 'Add supplier' }).click()
  await page.getByRole('button', { name: 'Save supplier' }).click()
  await expect(page.getByText('Supplier name is required')).toBeVisible()
  await page.getByLabel('Supplier Name *').fill(`CTSUP ${tag}`)
  await page.getByLabel('Phone').fill('9876543210')
  await page.getByLabel('Place').fill('Kochi')
  await page.getByRole('button', { name: 'Save supplier' }).click()
  await expect(page).toHaveURL(/\/supplier\//)
  await expect(page.getByTestId('supplier-detail-page')).toContainText(`CTSUP ${tag}`)
  await page.goto('/contacts')
  await page.getByLabel('Search contacts').fill(`CTSUP ${tag}`)
  const row = page.getByTestId('contact-row').filter({ hasText: `CTSUP ${tag}` })
  await expect(row).toHaveCount(1)
  await row.getByRole('button', { name: /^Actions for/ }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  await page.getByLabel('Place').fill('Thrissur')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(row).toContainText('Thrissur')
  await row.getByRole('button', { name: /^Actions for/ }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(row).toHaveCount(0)
})

test('broker create validates commission and shows on list', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/brokers/quick-create')
  await page.getByLabel('Broker Name *').fill(`CTBRO ${tag}`)
  await page.getByLabel('Commission (%)').fill('abc')
  await page.getByRole('button', { name: 'Save broker' }).click()
  await expect(page.getByText('Enter a valid number')).toBeVisible()
  await page.getByLabel('Commission (%)').fill('2.5')
  await page.getByRole('button', { name: 'Save broker' }).click()
  await expect(page).toHaveURL(/\/broker\//)
  await expect(page.getByTestId('broker-metrics')).toBeVisible()
  await page.goto('/contacts?tab=brokers')
  await expect(page.getByTestId('contact-row').filter({ hasText: `CTBRO ${tag}` })).toContainText('2.5%')
})

test('supplier detail lists purchases and totals', async ({ page }) => {
  const ref = await createSupplierAndItem(s, `CTDET ${tag}`, `CTITEM ${tag}`)
  const p = await createPurchase(s, ref, { qty: 4 })
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(`/supplier/${ref.supplierId}`)
  await expect(page.getByTestId('entity-purchase-row').filter({ hasText: p.human_id })).toBeVisible()
  await expect(page.getByTestId('entity-stats')).toContainText('Bills')
  await page.getByTestId('entity-purchase-row').first().click()
  await expect(page).toHaveURL(/\/purchase\/detail\//)
})
