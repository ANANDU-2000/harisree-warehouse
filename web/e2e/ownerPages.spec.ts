import { expect, test } from './fixtures'
import { seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })

test('owner dashboard loads summary; backup downloads stock excel', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/settings/owner-dashboard')
  await expect(page.getByTestId('owner-summary')).toContainText('Spend (7d)')
  await expect(page.getByText('No delivery attempts yet')).toBeVisible()
  await page.goto('/settings/backup')
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download stock Excel' }).click()])
  expect(dl.suggestedFilename()).toMatch(/^stock_inventory_.*\.xlsx$/)
})
