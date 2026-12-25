import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type SeedPurchase, type Seeded } from './seed'

/** Advice: one quiet line, a fact from the shop's own data. The server is the real one, no AI is used. */
let s: Seeded
let supplier: string
let item: string
let ref: Awaited<ReturnType<typeof createSupplierAndItem>>
let late: SeedPurchase
test.beforeAll(async () => {
  s = await seed()
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  supplier = `ADVICE TRADERS ${tag}`
  ref = await createSupplierAndItem(s, supplier, `ADVICE RICE ${tag} 50KG`)
  item = ref.itemName
  for (const [i, qty] of [18, 19, 21, 22].entries()) await createPurchase(s, ref, { qty, ageDays: 48 - i * 9 })
  late = await createPurchase(s, ref, { qty: 20, ageDays: 9, paymentDays: 3 })
  await call(`/v1/businesses/${s.businessId}/stock/${ref.itemId}/physical-count`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ counted_qty: 40 }) })
})
const as = (page: Page, who: 'owner' | 'staff' = 'owner') => page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s[who].refresh)
const isPhone = () => test.info().project.name === 'phone'
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

test('New purchase: far more than usual is said in one line that covers no button, and stays closed', async ({ page }) => {
  await as(page)
  await page.goto('/purchase/new')
  const box = page.getByTestId('supplier-field').getByRole('combobox')
  await box.fill(supplier.slice(0, 12))
  await page.getByRole('option', { name: new RegExp(supplier) }).click()
  if (isPhone()) await page.getByRole('button', { name: 'Continue →' }).click()
  const sheet = page.getByTestId('item-entry-sheet')
  await expect(async () => {
    await page.getByRole('button', { name: 'Add item' }).click()
    await expect(sheet).toBeVisible({ timeout: 1500 })
  }).toPass({ timeout: 20_000 })
  await sheet.getByRole('combobox').first().fill(item)
  await page.getByRole('option', { name: new RegExp(item) }).first().click()
  await page.waitForTimeout(700)
  await sheet.getByLabel('Bags', { exact: false }).fill('200')
  await sheet.getByLabel('Buy ₹/kg').fill('55')
  await page.getByRole('button', { name: 'Save item' }).click()
  const line = page.getByTestId('advice-line')
  await expect(line).toHaveCount(1)
  await expect(line).toContainText('usual is 20 bags. You typed 200.')
  await line.scrollIntoViewIfNeeded()
  const l = (await line.boundingBox())!
  for (const b of await page.locator('footer button').all()) {
    if (!(await b.isVisible())) continue
    const r = (await b.boundingBox())!
    expect(r.y >= l.y + l.height || l.y >= r.y + r.height || l.x >= r.x + r.width || r.x >= l.x + l.width).toBe(true)
  }
  await fits(page)
  await line.getByRole('button', { name: 'Close tip' }).click()
  await expect(line.filter({ hasText: 'usual is' })).toHaveCount(0)
})

test('a bill that is late and not received, and a count far from the app, each say it; staff see no money', async ({ page }) => {
  await as(page)
  await page.goto(`/purchase/detail/${late.id}`)
  const tip = page.getByTestId('advisor-tip')
  await expect(tip).toContainText('Ordered 9 days ago, not received yet.')
  await fits(page)
  await tip.getByRole('button', { name: 'Close tip' }).click()
  await expect(tip).toHaveCount(0) // quiet for the rest of this visit
  await page.reload()
  await expect(tip).toContainText('6 days late')
  await page.goto(`/supplier/${ref.supplierId}`)
  await expect(tip).toContainText('₹')
  await page.goto(`/catalog/item/${ref.itemId}`)
  const card = page.getByTestId('item-stock-card')
  await card.getByLabel(/Physical stock now/).fill('38')
  await expect(card.getByTestId('advice-line')).toHaveCount(0) // close enough
  await card.getByLabel(/Physical stock now/).fill('4')
  await expect(card.getByTestId('advice-line')).toContainText('The app has 40 bags. Count again?')
  await fits(page)
})

test('receiving less than ordered says so once', async ({ page }) => {
  await as(page, 'staff')
  await page.goto(`/staff/receive/${late.id}`)
  const got = page.getByLabel(/Received/)
  await expect(got).toHaveValue('20')
  await expect(page.getByTestId('advice-line')).toHaveCount(0)
  await got.fill('15')
  await expect(page.getByTestId('advice-line')).toContainText('5 bags less than ordered')
  await expect(page.locator('main')).not.toContainText('₹')
  await fits(page)
})

test('advice can be turned off in Settings', async ({ page }) => {
  await as(page)
  await page.goto('/settings')
  await page.getByRole('tab', { name: /^Notifications/ }).click()
  const sw = page.getByRole('switch', { name: /Show advice/ }).or(page.getByRole('checkbox', { name: /Show advice/ })).first()
  await expect(sw).toBeChecked()
  await sw.click({ force: true })
  await expect(sw).not.toBeChecked()
  await page.goto(`/purchase/detail/${late.id}`)
  await expect(page.getByText(late.human_id).first()).toBeVisible()
  await page.waitForTimeout(2500)
  await expect(page.getByTestId('advisor-tip')).toHaveCount(0)
})

test('an answer opens the bill it came from; a question without data is listed for the owner without a name', async ({ page }) => {
  await call(`/v1/businesses/${s.businessId}/learning/unanswered`, { method: 'POST', token: s.staff.access, body: JSON.stringify({ q: 'what is our profit', why: 'none' }) })
  await as(page)
  await page.goto('/assistant')
  await page.getByRole('textbox', { name: 'Message' }).fill(`who sells ${item}`)
  await page.getByRole('button', { name: /send/i }).click()
  const from = page.getByTestId('report-source').last()
  await expect(from).toContainText('From your bills')
  await fits(page)
  await from.click()
  await expect(page).toHaveURL(new RegExp(`/purchase/detail/${late.id}`))
  await page.goto('/settings/learning')
  const card = page.getByTestId('learning-unanswered')
  await expect(card).toContainText('what is our profit')
  await fits(page)
  await card.getByRole('button', { name: 'Remove what is our profit' }).click()
  await expect(card).toHaveCount(0)
})

test('list all suppliers gives the names, how to gives the steps', async ({ page }) => {
  await as(page)
  await page.goto('/assistant')
  const ask = async (q: string) => { await page.getByRole('textbox', { name: 'Message' }).fill(q); await page.getByRole('button', { name: /send/i }).click() }
  await ask('list all suppliers')
  const names = page.locator('main a[href^="/supplier/"]')
  const known = (await call<unknown[]>(`/v1/businesses/${s.businessId}/suppliers`, { token: s.owner.access })).length
  await expect(names).toHaveCount(Math.min(8, known))
  if (known > 8) { // the rest is one tap away, and one tap closes it again
    await page.getByTestId('report-all').last().click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.locator('a[href^="/supplier/"]')).toHaveCount(Math.min(50, known))
    await expect(sheet.getByRole('link', { name: new RegExp(supplier) })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
  } else await expect(page.getByRole('link', { name: new RegExp(supplier) })).toBeVisible()
  await expect(page.getByText('NaN')).toHaveCount(0)
  await fits(page)
  await ask('how to connect chatgpt')
  await expect(page.getByTestId('report-steps')).toBeVisible()
  await expect(page.getByTestId('report-steps')).toContainText('Claude or ChatGPT')
  await fits(page)
})
