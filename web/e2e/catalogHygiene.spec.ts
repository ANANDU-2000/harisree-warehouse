import { expect, test } from './fixtures'
import { createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })
const auth = (page: import('@playwright/test').Page) => page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)

test('missing codes: generate a code; reorder levels: save a threshold', async ({ page }) => {
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  const ref = await createSupplierAndItem(s, `HSUP ${tag}`, `HYGX ${tag}`)
  await auth(page)
  await page.goto('/catalog/missing-codes')
  const first = page.getByTestId('missing-code-row').first()
  await expect(first).toBeVisible()
  const name = (await first.locator('span').first().innerText()).trim()
  await first.getByRole('button', { name: 'Generate' }).click()
  await expect(page.getByText(new RegExp(name.replace(/[()]/g, '.') + ' · code'))).toBeVisible()
  await page.goto('/catalog/setup-reorder-levels')
  await page.getByLabel('Search item/category/subcategory').fill(`HYGX ${tag}`)
  const r2 = page.getByTestId('reorder-setup-row').filter({ hasText: `HYGX ${tag}` })
  await expect(r2).toHaveCount(1)
  await page.getByRole('button', { name: 'Save reorder levels' }).click()
  await expect(page.getByText('Enter at least one threshold above 0')).toBeVisible()
  await r2.getByRole('textbox').fill('5')
  await page.getByRole('button', { name: 'Save reorder levels' }).click()
  await expect(page).toHaveURL(/missing-codes/)
  await page.goto('/catalog/setup-reorder-levels')
  await page.getByLabel('Search item/category/subcategory').fill(`HYGX ${tag}`)
  await expect(page.getByText('No items match search').or(page.getByText('All reorder levels set'))).toBeVisible()
  void ref
})

test('duplicates page loads for owner', async ({ page }) => {
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  await createSupplierAndItem(s, `DSUP ${tag}`, `Dupe Rice ${tag}`)
  await createSupplierAndItem(s, `DSUP2 ${tag}`, `Dupe Rice ${tag}x`)
  await auth(page)
  await page.goto('/catalog/duplicates')
  await expect(page.getByTestId('duplicates-page')).toBeVisible()
  await expect(page.getByTestId('dup-pair').first().or(page.getByText('No similar names found'))).toBeVisible()
})
