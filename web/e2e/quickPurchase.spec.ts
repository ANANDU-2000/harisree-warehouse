import { expect, test } from './fixtures'
import { createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })

test('staff item page Add stock: validation, supplier required, saves', async ({ page }) => {
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  const ref = await createSupplierAndItem(s, `QSUP ${tag}`, `QITEM ${tag}`)
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.staff.refresh)
  await page.goto(`/catalog/item/${ref.itemId}`)
  await page.getByRole('button', { name: 'Add stock' }).first().click()
  const sheet = page.getByTestId('quick-purchase-sheet')
  await sheet.getByRole('button', { name: 'Add purchase' }).click()
  await expect(sheet.getByText('Enter a quantity')).toBeVisible()
  await sheet.getByLabel('Purchase quantity').fill('12')
  await expect(sheet.getByTestId('updated-stock')).toContainText('After adding')
  await sheet.getByRole('button', { name: 'Add purchase' }).click()
  await expect(sheet.getByText('Select a supplier')).toBeVisible()
  await sheet.getByLabel('Supplier').selectOption({ label: `QSUP ${tag}` })
  await sheet.getByRole('button', { name: 'Add purchase' }).click()
  await expect(sheet).toBeHidden()
})

test('owner sees the staff purchases page, and the old today feed link still works', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/stock/staff-purchases')
  await expect(page.getByTestId('staff-purchases-page')).toBeVisible()
  await page.goto('/stock/today-feed')
  await expect(page).toHaveURL(/\/stock\?tab=today/)
})
