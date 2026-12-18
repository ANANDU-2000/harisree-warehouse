import { expect, test } from './fixtures'
import { createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })

test('batch add: validation then create linked to supplier; category items page loads', async ({ page }) => {
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  const ref = await createSupplierAndItem(s, `BSUP ${tag}`, `BASE ${tag}`)
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(`/supplier/${ref.supplierId}/batch-items`)
  await page.getByRole('button', { name: 'Save items' }).click()
  await expect(page.getByText('Add at least one item name.')).toBeVisible()
  await page.getByLabel('Item name').fill(`BATCHX ${tag}`)
  await page.getByRole('button', { name: 'Save items' }).click()
  await expect(page.getByText('Each row needs a subcategory (type).')).toBeVisible()
  const cat = page.getByLabel('Category *', { exact: true })
  await cat.selectOption({ index: 1 })
  await page.getByLabel('Subcategory *').selectOption({ index: 1 })
  await page.getByLabel('Unit').selectOption('wholesale_bag')
  await page.getByRole('button', { name: 'Save items' }).click()
  await expect(page.getByText(/Bag items need weight in name/)).toBeVisible()
  await page.getByLabel('Item name').fill(`BATCHX ${tag} 25KG`)
  await page.getByRole('button', { name: 'Save items' }).click()
  await expect(page).toHaveURL(new RegExp(`/supplier/${ref.supplierId}|/catalog`))
  await page.goto('/catalog/missing-codes')
  await page.goto('/contacts/category?name=Rice')
  await expect(page.getByTestId('category-items-page')).toBeVisible()
})
