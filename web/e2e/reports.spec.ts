import { expect, test } from './fixtures'
import { createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })

test('reports: overview totals, tabs, item drill to purchase, CSV export', async ({ page }) => {
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  const ref = await createSupplierAndItem(s, `RPSUP ${tag}`, `RPITEM ${tag}`)
  await createPurchase(s, ref, { qty: 4 })
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/reports?period=today')
  await expect(page.getByTestId('report-kpis')).toBeVisible()
  await expect(page.getByTestId('report-kpis')).toContainText('Bills')
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()])
  expect(dl.suggestedFilename()).toMatch(/^report_overview_.*\.csv$/)
  await page.getByRole('button', { name: 'Suppliers' }).click()
  await expect(page.getByText(`RPSUP ${tag}`)).toBeVisible()
  await page.getByRole('button', { name: 'Items' }).click()
  await page.getByText(`RPITEM ${tag}`).click()
  await expect(page.getByTestId('report-item-page')).toContainText(`RPITEM ${tag}`)
  await page.getByRole('button').filter({ hasText: 'PUR-' }).first().click()
  await expect(page).toHaveURL(/\/purchase\/detail\//)
})
