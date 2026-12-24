import { expect, test } from './fixtures'
import { call, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let tag: string
test.beforeAll(async () => { s = await seed(); tag = Math.random().toString(36).slice(2, 6).toUpperCase() })
const b = () => `/v1/businesses/${s.businessId}`

test('reorder list: pending → ordered → done and remove', async ({ page }) => {
  const ref = await createSupplierAndItem(s, `RSUP ${tag}`, `REORDX ${tag}`)
  await call(`${b()}/stock/${ref.itemId}/reorder`, { method: 'POST', token: s.owner.access, body: JSON.stringify({}) })
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/stock/reorder')
  await page.getByLabel('Search reorder items').fill(`REORDX ${tag}`)
  const row = page.getByTestId('reorder-row').filter({ hasText: `REORDX ${tag}` })
  await expect(row).toHaveCount(1)
  await row.getByRole('button', { name: 'Ordered' }).click()
  await expect(row).toHaveCount(0)
  await page.getByRole('tab', { name: 'Ordered' }).or(page.getByRole('button', { name: 'Ordered', exact: true })).first().click()
  await expect(row).toHaveCount(1)
  await row.getByRole('button', { name: 'Mark done' }).click()
  await expect(row).toHaveCount(0)
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(row).toHaveCount(1)
  await row.getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('button', { name: 'Remove', exact: true }).last().click()
  await expect(row).toHaveCount(0)
})

test('opening setup: set one item, bulk validation', async ({ page }) => {
  const ref = await createSupplierAndItem(s, `OSUP ${tag}`, `OPENX ${tag}`)
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/stock/opening-setup')
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByLabel('Search opening items').fill(`OPENX ${tag}`)
  const row = page.getByTestId('opening-row').filter({ hasText: `OPENX ${tag}` })
  await expect(row).toHaveCount(1)
  await row.getByRole('button', { name: 'Set opening' }).click()
  await page.getByRole('textbox', { name: 'Opening stock', exact: true }).fill('12')
  await page.getByRole('button', { name: 'Save Opening Stock' }).click()
  await expect(row).toContainText('Opening 12')
  await row.getByLabel(`Select OPENX ${tag}`).check()
  await page.getByRole('button', { name: 'Set opening qty' }).click()
  await page.getByRole('button', { name: 'Apply to selected' }).click()
  await expect(page.getByText('Enter a valid opening stock quantity')).toBeVisible()
  void ref
})
