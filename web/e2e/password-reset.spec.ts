import { expect, test } from './fixtures'
import { createStaff, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => {
  s = await seed()
})

test('forgot password: validation and the info banner', async ({ page }) => {
  await page.goto('/forgot-password')
  await expect(page.getByRole('heading', { name: 'Forgot password?' })).toBeVisible()
  await expect(page.getByText('Password reset email is not enabled yet.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(page.getByText('Email is required')).toBeVisible()
  await page.getByLabel('Email').fill('not-an-email')
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(page.getByText('Enter a valid email')).toBeVisible()
})

test('full reset: request, dev link, new password, sign in', async ({ page }) => {
  const u = await createStaff(s)
  const newPass = `New-${Date.now()}-Pw`
  await page.goto('/forgot-password')
  await page.getByLabel('Email').fill(u.email)
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(page.getByText('Request recorded.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Set new password (dev)' }).click()
  await expect(page).toHaveURL(/\/reset-password\?token=/)

  await page.getByRole('button', { name: 'Update password' }).click()
  await expect(page.getByText('Password is required')).toBeVisible()
  await expect(page.getByText('Confirm your password')).toBeVisible()
  await page.getByLabel('New password', { exact: true }).fill('short')
  await page.getByLabel('Confirm password').fill('other')
  await page.getByRole('button', { name: 'Update password' }).click()
  await expect(page.getByText('Use at least 8 characters', { exact: true })).toBeVisible()
  await expect(page.getByText('Passwords do not match')).toBeVisible()

  await page.getByLabel('New password', { exact: true }).fill(newPass)
  await page.getByLabel('Confirm password').fill(newPass)
  await page.getByRole('button', { name: 'Update password' }).click()
  await expect(page.getByText('Password updated. You can sign in now.')).toBeVisible()
  await page.getByRole('button', { name: 'Go to sign in' }).click()

  await expect(page).toHaveURL(/\/login$/)
  await page.getByLabel('Email').fill(u.email)
  await page.getByLabel('Password', { exact: true }).fill(newPass)
  await page.getByRole('button', { name: 'Sign In' }).click()
  await expect(page).toHaveURL(/\/staff\/home$/)
})

test('reset link with a bad token shows the server message', async ({ page }) => {
  await page.goto('/reset-password?token=bogus-token')
  await page.getByLabel('New password', { exact: true }).fill('Abcdefgh1')
  await page.getByLabel('Confirm password').fill('Abcdefgh1')
  await page.getByRole('button', { name: 'Update password' }).click()
  await expect(page.getByRole('alert')).not.toBeEmpty()
  await expect(page).toHaveURL(/\/reset-password/)
})

test('reset link without a token', async ({ page }) => {
  await page.goto('/reset-password')
  await expect(page.getByRole('heading', { name: 'Invalid link' })).toBeVisible()
  await page.getByRole('button', { name: 'Request reset link' }).click()
  await expect(page).toHaveURL(/\/forgot-password$/)
})
