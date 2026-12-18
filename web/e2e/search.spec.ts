import { expect, test } from './fixtures'
import { createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let tag: string
let ref: { supplierId: string; itemId: string; itemName: string }
let human: string

test.beforeAll(async () => {
  s = await seed()
  tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  ref = await createSupplierAndItem(s, `SEARCHCO ${tag}`, `QZITEM ${tag} 5KG`)
  human = (await createPurchase(s, ref, { qty: 3 })).human_id
})

test('owner searches items, bills and suppliers, then recents are remembered', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/search')
  await expect(page.getByTestId('search-idle')).toBeVisible()
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill('q')
  await expect(page.getByTestId('search-idle')).toBeVisible()
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill(`QZITEM ${tag}`)
  await expect(page.getByTestId('search-item').filter({ hasText: ref.itemName })).toBeVisible()
  await expect(page.getByTestId('search-bill').filter({ hasText: human })).toBeVisible()
  await page.getByRole('button', { name: /^Suppliers \(/ }).click()
  await expect(page.getByTestId('search-item')).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill('zzqq-nothing-here')
  await expect(page.getByText('No matching results')).toBeVisible()
  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(page.getByTestId('search-recents')).toContainText(`QZITEM ${tag}`)
  await page.getByTestId('search-recents').getByRole('button', { name: `QZITEM ${tag}` }).click()
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByTestId('search-item').filter({ hasText: ref.itemName }).click()
  await expect(page).toHaveURL(new RegExp(`/catalog/item/${ref.itemId}`))
})

test('staff search hides contacts and opens a bill in staff history', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.staff.refresh)
  await page.goto('/staff/search')
  await expect(page.getByRole('button', { name: 'Item gallery' })).toBeVisible()
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill(`QZITEM ${tag}`)
  await expect(page.getByTestId('search-item').filter({ hasText: ref.itemName })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Suppliers \(/ })).toHaveCount(0)
  await page.getByTestId('search-bill').filter({ hasText: human }).click()
  await expect(page).toHaveURL(/\/staff\/purchase-history\//)
})
