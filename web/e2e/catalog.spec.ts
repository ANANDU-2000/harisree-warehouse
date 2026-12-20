import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, seed, type Seeded } from './seed'

let s: Seeded
const b = () => `/v1/businesses/${s.businessId}`
const cats = () => call<{ id: string; name: string }[]>(`${b()}/item-categories`, { token: s.owner.access })
test.beforeAll(async () => { s = await seed() })
const go = async (page: Page, path: string) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(path)
}

test('lists categories with counts that match the API', async ({ page }) => {
  const tag = `ZQ${Date.now().toString(36).toUpperCase()}`
  const c = await call<{ id: string }>(`${b()}/item-categories`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ name: `${tag} Grains` }) })
  await call(`${b()}/item-categories/${c.id}/category-types`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ name: `${tag} Rice` }) })
  await call(`${b()}/item-categories/${c.id}/category-types`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ name: `${tag} Dal` }) })
  const idx0 = await call<{ category_id: string }[]>(`${b()}/category-types-index`, { token: s.owner.access })
  const n = idx0.filter((t) => t.category_id === c.id).length
  expect(n).toBeGreaterThanOrEqual(2)
  await go(page, '/catalog')
  await expect(page.getByTestId('catalog-category').first()).toBeVisible()
  await page.getByLabel('Search categories').fill(tag)
  const row = page.getByTestId('catalog-category').filter({ hasText: `${tag} Grains` })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(`${n} ${n === 1 ? "subcategory" : "subcategories"} · 0 items`)
  await expect(row.getByTestId('catalog-category-name').locator('mark').first()).toContainText(tag)
  await expect(page.getByTestId('catalog-suggestions')).toContainText(`${tag} Grains`)
  await row.getByRole('button', { name: `${tag} Grains` }).first().click()
  await expect(page).toHaveURL(new RegExp(`/catalog/category/${c.id}`))
})

test('search with no match shows the empty state and clears', async ({ page }) => {
  await go(page, '/catalog')
  await page.getByLabel('Search categories').fill('qqqqzzzzxxxxwwww')
  await expect(page.getByTestId('catalog-empty')).toContainText('No matches')
  await page.getByRole('button', { name: 'Clear search' }).first().click()
  await expect(page.getByTestId('catalog-category').first()).toBeVisible()
})

test('add category with first subcategory, rename and delete', async ({ page }) => {
  const tag = `ZA${Date.now().toString(36).toUpperCase()}`
  await go(page, '/catalog')
  await page.getByTestId('catalog-add-category').click()
  const sheet = page.getByTestId('quick-taxonomy')
  await sheet.getByLabel('Category name').fill(`${tag} Spices`)
  await sheet.getByLabel('Subcategory (optional)').fill(`${tag} Chilli`)
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect.poll(async () => (await cats()).some((c) => c.name === `${tag} Spices`)).toBe(true)
  const made = (await cats()).find((c) => c.name === `${tag} Spices`)!
  const readMine = async () => (await call<{ category_id: string; name: string }[]>(`${b()}/category-types-index`, { token: s.owner.access })).filter((t) => t.category_id === made.id)
  // the UI creates the category first and the subcategory in a second request
  await expect.poll(async () => (await readMine()).map((t) => t.name)).toContain(`${tag} Chilli`)
  const mine = await readMine()

  await page.getByLabel('Search categories').fill(tag)
  await expect(page.getByTestId('catalog-category').filter({ hasText: `${tag} Spices` })).toContainText(`${mine.length} ${mine.length === 1 ? "subcategory" : "subcategories"}`)
  await page.getByRole('button', { name: `Actions for ${tag} Spices` }).click()
  await page.getByRole('button', { name: 'Rename' }).click()
  await page.getByLabel('Category name').fill(`${tag} Masala`)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await cats()).some((c) => c.name === `${tag} Masala`)).toBe(true)

  await page.getByLabel('Search categories').fill(`${tag} Masala`)
  await page.getByRole('button', { name: `Actions for ${tag} Masala` }).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete' }).last().click()
  await expect.poll(async () => (await cats()).some((c) => c.id === made.id)).toBe(false)
})

test('add category validates an empty name', async ({ page }) => {
  await go(page, '/catalog')
  await page.getByTestId('catalog-add-category').click()
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByTestId('quick-taxonomy')).toContainText('Enter a name')
})
