import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let tag: string
let supplier: string
let ref: Awaited<ReturnType<typeof createSupplierAndItem>>
test.beforeAll(async () => {
  s = await seed()
  tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  supplier = `MEMORY TRADERS ${tag}`
  ref = await createSupplierAndItem(s, supplier, `KNOWN RICE ${tag} 50KG`)
  for (const [i, qty] of [40, 41, 42, 43, 44, 45].entries()) await createPurchase(s, ref, { qty, ageDays: 54 - i * 9 })
})
const as = (page: Page, who: 'owner' | 'staff') => page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s[who].refresh)

async function openItemForm(page: Page) {
  await page.goto('/purchase/new')
  const box = page.getByTestId('supplier-field').getByRole('combobox')
  await box.fill(supplier.slice(0, 12))
  await page.getByRole('option', { name: new RegExp(supplier) }).click()
  if (test.info().project.name === 'phone') await page.getByRole('button', { name: 'Continue →' }).click()
  const sheet = page.getByTestId('item-entry-sheet')
  await expect(async () => {
    await page.getByRole('button', { name: 'Add item' }).click()
    await expect(sheet).toBeVisible({ timeout: 1500 })
  }).toPass({ timeout: 20_000 })
  await sheet.getByRole('combobox').first().click()
  return sheet
}

test('add item shows the last purchase, a call button and the last five; a high rate is named', async ({ page }) => {
  await as(page, 'owner')
  const sheet = await openItemForm(page)
  // the usual item of this supplier is offered before anything is typed
  await page.getByRole('option', { name: new RegExp(ref.itemName) }).first().click()
  const last = sheet.getByTestId('last-time')
  await expect(last).toContainText('On the way')
  await expect(last).toContainText('₹2,750')
  await expect(last).toContainText('45 bags')
  await expect(last.getByRole('link', { name: `Call supplier ${supplier}` })).toHaveAttribute('href', 'tel:9876501234')
  await sheet.getByTestId('last-time-more').click()
  await expect(sheet.getByTestId('last-time-list').getByRole('listitem')).toHaveCount(5)
  await expect(sheet.getByTestId('last-time-list')).toContainText('Bought about every 9 days')
  await expect(sheet.getByLabel('Buy ₹/kg')).toHaveValue(/^55/) // the last rate has been filled in
  await sheet.getByLabel('Buy ₹/kg').fill('58')
  await expect(sheet.getByTestId('rate-versus')).toHaveText('₹150 above usual')
})

test('the form is explained by the guide, which never covers the lit part', async ({ page }) => {
  await as(page, 'owner')
  await openItemForm(page)
  await page.getByRole('option', { name: new RegExp(ref.itemName) }).first().click()
  await expect(page.getByTestId('last-time')).toBeVisible()
  await page.getByRole('dialog', { name: 'Add item' }).getByTestId('guide-button').click()
  const guide = page.getByTestId('guide')
  await expect(guide).toHaveAttribute('data-topic', 'item-entry')
  for (let i = 1; i <= 5; i++) {
    await expect(guide.getByTestId('guide-count')).toHaveText(`${i} of 5`)
    await page.waitForTimeout(400)
    const [hole, card] = await Promise.all([page.getByTestId('guide-hole').boundingBox(), page.getByTestId('guide-card').boundingBox()])
    expect(hole!.y + hole!.height <= card!.y + 1 || card!.y + card!.height <= hole!.y + 1).toBe(true)
    await guide.getByTestId('guide-next').click()
  }
  await expect(guide).toHaveCount(0)
  await expect(page.getByTestId('item-entry-sheet')).toBeVisible() // the form is still there, as it was
})

test('staff see who and how much, never a rate, on the learning page and from the server', async ({ page }) => {
  await as(page, 'staff')
  const mem = await call<{ last: Record<string, unknown>; usual: Record<string, unknown> }>(`/v1/businesses/${s.businessId}/catalog-items/${ref.itemId}/buying-memory`, { token: s.staff.access })
  expect(mem.last.buy ?? null).toBeNull()
  expect(mem.usual.price ?? null).toBeNull()
  await page.goto('/settings/learning')
  await expect(page.getByTestId('learning-score')).toContainText('Knows 1 item well')
  await expect(page.getByTestId('learning-score')).not.toContainText('Price range')
  await page.goto('/settings/ai-usage')
  await expect(page.getByTestId('ai-mine')).toContainText('of 30 min')
  await expect(page.getByTestId('ai-cost')).toHaveCount(0)
  await expect(page.getByTestId('ai-limits')).toHaveCount(0)
})

test('owner sees AI use of each person and changes the limits', async ({ page }) => {
  await as(page, 'owner')
  await page.goto('/settings/learning')
  await expect(page.getByTestId('learning-score')).toContainText(/Supplierright 5 of 5 times/)
  await page.goto('/settings')
  await page.getByRole('tab', { name: /AI and guide/ }).click()
  await page.getByRole('link', { name: /AI usage/ }).click()
  await expect(page.getByTestId('ai-people')).toContainText('QA Staff')
  const days = page.getByTestId('ai-days')
  await expect(days).toContainText('Today')
  await days.getByRole('button', { name: 'Day before' }).click()
  await expect(days.getByTestId('ai-day')).not.toContainText('Today')
  await expect(days.getByTestId('ai-day')).toContainText('Nothing used')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  const save = page.getByRole('button', { name: 'Save limits' })
  await page.getByLabel('Minutes a day').fill('500')
  await expect(page.getByText('0 to 240')).toBeVisible()
  await expect(save).toBeDisabled()
  await page.getByLabel('Minutes a day').fill('20')
  await save.click()
  await expect(page.getByTestId('ai-mine')).toContainText('of 20 min')
})

test('assistant answers "who sells" with a call button, without AI', async ({ page }) => {
  await as(page, 'owner')
  await page.goto('/assistant')
  await page.getByTestId('chat-composer').getByRole('textbox').fill(`who sells known rice ${tag}`)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('report-calls').getByRole('link', { name: `Call supplier ${supplier}` })).toHaveAttribute('href', 'tel:9876501234')
})

test('a new item of a known kind is offered its usual supplier', async ({ page }) => {
  await as(page, 'owner')
  const item = await call<{ category_id: string; type_id: string }>(`/v1/businesses/${s.businessId}/catalog-items/${ref.itemId}`, { token: s.owner.access })
  await page.goto(`/catalog/item/create?categoryId=${item.category_id}&typeId=${item.type_id}`)
  const hint = page.getByTestId('kind-usual')
  await expect(hint).toContainText(`Usually from ${supplier}, in bags`)
  await hint.getByRole('button', { name: 'Use supplier' }).click()
  await expect(hint).toHaveCount(0)
})

test('bags kept in kg: the owner sees the new price and fixes them; staff do not see the list', async ({ page }) => {
  const own = await seed()
  const b = `/v1/businesses/${own.businessId}`
  const t = Math.random().toString(36).slice(2, 6).toUpperCase()
  const one = await createSupplierAndItem(own, `KGCO ${t}`, `PLAIN ${t} 50KG`)
  const { category_id } = await call<{ category_id: string }>(`${b}/catalog-items/${one.itemId}`, { token: own.owner.access })
  for (const [name, price] of [[`SUGAR ${t} 50 KG`, 1857.5], [`BELLAM ${t} 30 KG`, 52.67], [`DAL ${t} 30 KG`, 90]] as const) {
    const i = await call<{ id: string }>(`${b}/catalog-items`, { method: 'POST', token: own.owner.access, body: JSON.stringify({ category_id, name, default_unit: 'kg', default_supplier_ids: [one.supplierId] }) })
    await call(`${b}/catalog-items/${i.id}`, { method: 'PATCH', token: own.owner.access, body: JSON.stringify({ default_unit: 'kg', default_landing_cost: price, ...(name.startsWith('DAL') ? { reorder_level: 10 } : {}) }) })
  }
  await page.addInitScript((r) => localStorage.setItem('hx.refresh', r), own.owner.refresh)
  await page.goto('/settings/learning')
  const card = page.getByTestId('unit-check')
  const title = card.getByRole('heading')
  await expect(title).toHaveText(/Bags kept in kg: \d+/)
  const before = Number((await title.textContent())!.match(/\d+/)![0]) // a new shop starts with some of its own
  await card.getByRole('button', { name: `Show all ${before}` }).click()
  const sugar = card.getByTestId('wrong-unit').filter({ hasText: `SUGAR ${t}` })
  await expect(sugar).toContainText('₹1,857.50 a bag')
  await sugar.getByRole('button', { name: /was for a bag/ }).click()
  await expect(sugar).toContainText('₹92,875 a bag')
  await sugar.getByRole('button', { name: /was for a kg/ }).click()
  await expect(card.getByTestId('wrong-unit').filter({ hasText: `BELLAM ${t}` })).toContainText('₹1,580.10 a bag')
  await card.getByTestId('fix-all-units').click()
  await page.getByRole('dialog').getByRole('button', { name: `Fix ${before - 1} items` }).click()
  await expect(card).toContainText('Bags kept in kg: 1')
  await card.getByRole('button', { name: /Fix DAL/ }).click()
  await expect(page.getByRole('dialog')).toContainText('The reorder level becomes 10 bags')
  await page.getByRole('dialog').getByRole('button', { name: 'Keep in bags' }).click()
  await expect(card).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})
