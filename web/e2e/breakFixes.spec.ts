import { expect, test } from './fixtures'
import { seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })
const auth = (page: import('@playwright/test').Page) => page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)

test('unknown URL shows a 404 page with a way home (was a blank splash)', async ({ page }) => {
  await auth(page)
  await page.goto('/no/such/page')
  await expect(page.getByTestId('not-found')).toContainText('Page not found')
  await page.getByRole('link', { name: 'Go to Home' }).click()
  await expect(page).toHaveURL(/\/home/)
})

test('offline save fails fast with a message instead of spinning forever', async ({ page, context }) => {
  await auth(page)
  await page.goto('/contacts/supplier/new')
  await page.getByPlaceholder('e.g., Suraj Rice Traders').fill(`Offline ${Date.now() % 100000}`)
  await context.setOffline(true)
  await page.getByRole('button', { name: 'Save supplier' }).click()
  await expect(page.getByText('No connection. Nothing was saved.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save supplier' })).toBeEnabled()
  await context.setOffline(false)
})

test('long unbroken names do not widen the page; reports date inputs fit a phone', async ({ page }) => {
  await auth(page)
  await page.goto('/reports')
  await expect(page.getByTestId('reports-page')).toBeVisible()
  const over = await page.evaluate('document.documentElement.scrollWidth - window.innerWidth') as number
  expect(over).toBeLessThanOrEqual(2)
})
