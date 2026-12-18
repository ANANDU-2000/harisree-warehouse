import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let big: { supplierId: string; itemId: string; itemName: string }
let small: { supplierId: string; itemId: string; itemName: string }
let bigSup: string, smallSup: string
type Snap = { summary: { total_purchase: number }; categories: { category_name: string; total_purchase: number }[]; home_shell: { suppliers: { supplier_name: string; total_purchase: number }[] } }
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

test.beforeAll(async () => {
  s = await seed()
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  bigSup = `BIG TRADERS ${tag}`; smallSup = `SMALL MART ${tag}`
  big = await createSupplierAndItem(s, bigSup, `BKRICE ${tag} 50KG`)
  small = await createSupplierAndItem(s, smallSup, `BKDAL ${tag} 25KG`)
  await createPurchase(s, big, { qty: 10 }) // ₹27,500 · 10 bags · 500 kg
  await createPurchase(s, small, { qty: 2 }) // ₹5,500 · 2 bags · 100 kg
})

async function open(page: Page, tab: string) {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(`/home/breakdown-more?tab=${tab}`)
  await expect(page.getByTestId('home-breakdown')).toBeVisible()
}
const rows = (page: Page) => page.getByTestId('breakdown-row')

test('supplier tab: header + rows match home-overview, sorted, search, tap → supplier', async ({ page }) => {
  const now = new Date()
  const snap = await call<Snap>(`/v1/businesses/${s.businessId}/reports/home-overview?from=${ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29))}&to=${ymd(now)}&compact=true&shell_bundle=true`, { token: s.owner.access })
  expect(snap.home_shell.suppliers.map((x) => x.supplier_name).sort()).toEqual([bigSup, smallSup].sort())
  await open(page, 'supplier')
  await expect(page.getByRole('heading', { name: 'All — Supplier' })).toBeVisible()
  await expect(page.getByTestId('breakdown-total')).toContainText('₹33,000')
  await expect(page.getByTestId('breakdown-total')).toContainText('12 BAGS • 600 KG')
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).nth(0)).toContainText(bigSup)
  await expect(rows(page).nth(0)).toContainText('₹27,500')
  await expect(rows(page).nth(0)).toContainText('10 BAGS • 500 KG')
  await page.getByPlaceholder('Search title or quantity…').fill('100 kg')
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).nth(0)).toContainText(smallSup)
  await expect(page.getByTestId('breakdown-total')).toHaveCount(0) // header collapses while searching
  await rows(page).nth(0).click()
  await expect(page).toHaveURL(new RegExp(`/supplier/${small.supplierId}$`))
})

test('items tab opens the catalog ledger; category and subcategory tabs list rollups', async ({ page }) => {
  await open(page, 'items')
  await expect(page.getByRole('heading', { name: 'All — Items' })).toBeVisible()
  await expect(rows(page).nth(0)).toContainText(big.itemName)
  await rows(page).nth(0).click()
  await expect(page).toHaveURL(new RegExp(`/catalog/item/${big.itemId}/ledger$`))

  await page.goto('/home/breakdown-more?tab=category')
  await expect(page.getByRole('heading', { name: 'All — Category' })).toBeVisible()
  await expect(page.getByPlaceholder('Search title or quantity…')).toHaveCount(0)
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).nth(0)).toContainText('10 BAGS')
  await expect(rows(page).nth(0)).toContainText('₹27,500')

  await page.goto('/home/breakdown-more?tab=subcategory')
  await expect(page.getByRole('heading', { name: 'All — Subcategory' })).toBeVisible()
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).nth(1)).toContainText('₹5,500')

  await page.goto('/home/breakdown-more?tab=nonsense')
  await expect(page.getByRole('heading', { name: 'All — Category' })).toBeVisible()
})
