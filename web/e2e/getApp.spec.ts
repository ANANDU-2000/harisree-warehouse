/** The one link for the Android and the Windows app: works before sign-in, own device first, and never offers a file that is not there. */
import { expect, test } from './fixtures'
import { seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })

test('the page for the apps opens without sign-in and gives the files', async ({ page }, info) => {
  let there = false
  await page.route('**/download/apps.json', (r) => (there ? r.fulfill({ json: { version: '1.0.7', android: 'Harisree.apk', windows: 'HarisreeWarehouse-win-Setup.exe' } }) : r.fulfill({ contentType: 'text/html', body: '<!doctype html>' })))
  await page.goto('/get-app')
  await expect(page.getByTestId('get-app')).toContainText('The file is not ready yet')
  await expect(page.getByTestId('get-file')).toHaveCount(0)
  there = true
  await page.reload()
  await expect(page.getByTestId('get-file')).toHaveCount(2)
  await expect(page.getByText('App version 1.0.7')).toBeVisible()
  const first = await page.getByRole('heading', { level: 2 }).first().innerText()
  if (info.project.name === 'desktop') expect(first).toBe('Windows computer')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  await page.getByRole('button', { name: 'Use it in this browser' }).click()
  await expect(page).toHaveURL(/\/login$/)
})

test('Settings has the link, and staff do not read what the AI costs', async ({ page }) => {
  await page.addInitScript((t) => { if (!localStorage.getItem('hx.refresh')) localStorage.setItem('hx.refresh', t) }, s.staff.refresh)
  await page.goto('/settings?part=Account')
  await page.getByRole('link', { name: /Get the app/ }).click()
  await expect(page.getByTestId('get-app')).toBeVisible()
  await page.goBack()
  await page.goto('/settings/help')
  await expect(page.getByTestId('help-topic').first()).toBeVisible()
  await expect(page.getByTestId('help-about')).toHaveCount(0)
})
