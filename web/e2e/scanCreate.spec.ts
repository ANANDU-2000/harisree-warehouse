import { expect, test } from './fixtures'
import { seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })

for (const role of ['owner', 'staff'] as const) {
  test(`${role} scans an unknown code, creates the item, scans again and finds it`, async ({ page }) => {
    const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
    const refresh = role === 'owner' ? s.owner.refresh : s.staff.refresh
    await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), refresh)
    const code = `SC${tag}${Date.now() % 1000000}`
    await page.goto('/barcode/scan')
    await page.getByLabel('Barcode or item code').fill(code)
    await page.getByRole('button', { name: 'Look up' }).click()
    await expect(page.getByTestId('scan-notfound')).toBeVisible()
    await page.getByRole('button', { name: 'Create new item' }).click()
    await expect(page).toHaveURL(/quick-add-from-scan/)
    await page.getByLabel('Item name').fill(`SCANNEW ${tag} ${role}`)
    await page.getByLabel('Category', { exact: true }).selectOption({ index: 1 })
    await page.getByLabel('Subcategory').selectOption({ index: 1 })
    await page.getByRole('button', { name: 'Save item' }).click()
    await expect(page).toHaveURL(/\/catalog\/item\/[0-9a-f-]{36}/)
    await page.goto('/barcode/scan')
    await page.getByLabel('Barcode or item code').fill(code)
    await page.getByRole('button', { name: 'Look up' }).click()
    await expect(page.getByTestId('scan-result')).toContainText(new RegExp(`SCANNEW ${tag} ${role}`, 'i'))
  })
}
