import type { Page } from '@playwright/test'
import { API } from './seed'
import { expect, test } from './fixtures'
import { seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => {
  s = await seed()
})

async function signInAs(page: Page, who: 'owner' | 'staff') {
  const refresh = s[who].refresh
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), refresh)
}

test('signed-out user is sent to login', async ({ page }) => {
  await page.goto('/home')
  await expect(page).toHaveURL(/\/login$/)
})

test('owner gets owner shell and cannot open staff shell', async ({ page }, info) => {
  await signInAs(page, 'owner')
  await page.goto('/home')
  await expect(page).toHaveURL(/\/home$/)
  if (info.project.name === 'phone') {
    await expect(page.getByRole('link', { name: 'Purchases' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'New purchase' })).toBeVisible()
  } else {
    await expect(page.getByRole('link', { name: 'Purchases' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Catalog' })).toBeVisible()
  }
  await expect(page.getByTestId('home-page')).toBeVisible()
  await page.goto('/staff/home')
  await expect(page).toHaveURL(/\/home$/)
})

test('staff gets staff shell and is blocked from owner routes', async ({ page }) => {
  await signInAs(page, 'staff')
  await page.goto('/home')
  await expect(page).toHaveURL(/\/staff\/home$/)
  await expect(page.getByRole('link', { name: 'Stock' })).toBeVisible()
  for (const [from, to] of [
    ['/contacts', '/staff/home'],
    ['/stock', '/staff/stock'],
    ['/settings/users', '/settings'],
  ] as const) {
    await page.goto(from)
    await expect(page).toHaveURL(new RegExp(`${to.replace(/\//g, '\\/')}$`))
  }
})

test('backend enforces permissions for staff (403), allows owner', async ({ request }) => {
  const url = `${API}/v1/businesses/${s.businessId}/users`
  const staffRes = await request.get(url, { headers: { Authorization: `Bearer ${s.staff.access}` } })
  expect(staffRes.status()).toBe(403)
  const ownerRes = await request.get(url, { headers: { Authorization: `Bearer ${s.owner.access}` } })
  expect(ownerRes.status()).toBe(200)
})

test('quick actions match the Flutter FAB menu', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/home')
  await page.getByRole('button', { name: 'New purchase' }).click()
  for (const label of ['Add purchase', 'Add item', 'Scan barcode', 'Print labels', 'Stock adjustment'])
    await expect(page.getByRole('button', { name: label })).toBeVisible()
  await page.getByRole('button', { name: 'Add purchase' }).click()
  await expect(page).toHaveURL(/\/purchase\/new$/)
})
