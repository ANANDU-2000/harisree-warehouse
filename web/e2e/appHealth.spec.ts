/** App health: a crash in a staff member's app reaches the owner's hidden page, without what was typed. */
import { expect, test } from './fixtures'
import { call, createLead, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })

test('a fault on a staff phone is told, the owner sees it, copies it and marks it fixed', async ({ browser, page, baseURL }) => {
  const staff = await browser.newContext({ baseURL })
  const phone = await staff.newPage()
  await phone.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.staff.refresh)
  await phone.goto('/staff/home')
  await expect(phone.locator('main')).toBeVisible()
  const mark = Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6)
  const sent = phone.waitForResponse((r) => r.url().includes('/app-health') && r.request().method() === 'POST')
  await phone.evaluate((m) => { setTimeout(() => { throw new Error(`broken ${m} at "SUGAR 50KG" 9876543210`) }) }, mark)
  expect((await sent).status()).toBe(204)
  await staff.close()

  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/settings?part=Troubleshooting')
  await page.getByRole('link', { name: /App health/ }).click()
  const row = page.getByTestId('health-fault').filter({ hasText: `broken ${mark}` })
  await expect(row).toContainText('page /staff/home, staff')
  await expect(page.locator('main')).not.toContainText('SUGAR')
  await expect(page.locator('main')).not.toContainText('98765')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await row.getByRole('button', { name: 'Mark fixed' }).click()
  await expect(page.getByTestId('health-open').getByText(mark)).toHaveCount(0)
})

test('admin, manager and staff do not see it', async ({ browser, baseURL }) => {
  const people = { admin: await createLead(s, 'admin'), manager: await createLead(s, 'manager'), staff: s.staff }
  for (const who of ['admin', 'manager', 'staff'] as const) {
    const c = await browser.newContext({ baseURL }), p = await c.newPage()
    await p.addInitScript((t) => localStorage.setItem('hx.refresh', t), people[who].refresh)
    await p.goto(who === 'staff' ? '/staff/settings?part=Troubleshooting' : '/settings?part=Troubleshooting')
    await expect(p.getByText('Something not working?')).toBeVisible()
    await expect(p.getByText('App health')).toHaveCount(0)
    await c.close()
    await expect(call(`/v1/businesses/${s.businessId}/app-health`, { token: people[who].access })).rejects.toThrow()
  }
})
