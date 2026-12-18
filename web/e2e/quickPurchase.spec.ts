import { expect, test } from './fixtures'
import { createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })

test('item page Add qty: validation, supplier required, saves; staff purchases page loads', async ({ page }) => {
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  const ref = await createSupplierAndItem(s, `QSUP ${tag}`, `QITEM ${tag}`)
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(`/catalog/item/${ref.itemId}`)
  await page.getByRole('button', { name: 'Add qty' }).first().click()
  const sheet = page.getByTestId('quick-purchase-sheet')
  await sheet.getByRole('button', { name: 'Add purchase' }).click()
  await expect(sheet.getByText('Enter a quantity')).toBeVisible()
  await sheet.getByLabel('Purchase quantity').fill('12')
  await expect(sheet.getByTestId('updated-stock')).toContainText('Updated stock')
  await sheet.getByRole('button', { name: 'Add purchase' }).click()
  await expect(sheet.getByText('Select a supplier')).toBeVisible()
  await sheet.getByLabel('Supplier').selectOption({ label: `QSUP ${tag}` })
  await sheet.getByRole('button', { name: 'Add purchase' }).click()
  await expect(sheet).toBeHidden()
  await page.goto('/stock/staff-purchases')
  await expect(page.getByTestId('staff-purchases-page')).toBeVisible()
  await page.goto('/stock/today-feed')
  await expect(page).toHaveURL(/\/stock\?tab=today/)
})
