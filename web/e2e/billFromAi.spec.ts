/** A bill that ChatGPT or Claude read, the text of any AI pasted or shared, and how far a connection came. */
import { expect, test } from './fixtures'
import { callTool, connect } from './connect'
import { API, call, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded, key = ''
const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
const supplier = `BILLCO ${tag}`, known = `SUGAR ${tag} 50KG`
test.beforeAll(async () => { s = await seed(); await createSupplierAndItem(s, supplier, known); key = await connect(s) })
test.beforeEach(async ({ page }) => { await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh) })
const count = async () => (await call<unknown[]>(`/v1/businesses/${s.businessId}/trade-purchases`, { token: s.owner.access })).length
const noSideways = async (page: import('@playwright/test').Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

test('the Connected AI page says what to do next, and offers a way without connecting', async ({ page }) => {
  await page.goto('/settings/connected-ai')
  await expect(page.getByTestId('connected-row')).toContainText('has not asked anything yet')
  await expect(page.getByTestId('connected-hint')).toContainText('turn Harisree on')
  await expect(page.getByTestId('any-ai')).toContainText('Gemini')
  await noSideways(page)
  await page.screenshot({ path: `test-results/connected-${test.info().project.name}.png`, fullPage: true })
  await page.getByTestId('any-ai').getByRole('link', { name: 'Paste text' }).click()
  await expect(page.getByTestId('scan-draft-page')).toBeVisible()
})

test('a bill ChatGPT read: the new item, then the purchase, one record each', async ({ page }) => {
  const before = await count(), fresh = `PEAS ${tag}${test.info().project.name.slice(0, 1).toUpperCase()}`
  const r = await callTool(API, key, 'prepare_bill', { bills: [{ kind: 'purchase', supplier, date: null, total: 46000, lines: [
    { item: known, qty: 20, unit: 'bag', buy: 2100, buy_basis: 'per_unit', sell: 2200, sell_basis: 'per_unit', unclear: [] },
    { item: fresh, qty: 4, unit: 'bag', size: 25, buy: 1000, buy_basis: 'per_unit', sell: 1100, sell_basis: 'per_unit', unclear: [] }] }] })
  expect(r.bad, r.text).toBe(false)
  await page.goto('/waiting')
  await page.getByTestId('waiting-row').filter({ hasText: supplier }).click()
  await expect(page.getByTestId('scan-step')).toContainText('1 of 2')
  await noSideways(page)
  await page.screenshot({ path: `test-results/bill-items-${test.info().project.name}.png`, fullPage: true })
  const items = page.getByTestId('item-card')
  await expect(items).toContainText(fresh)
  if (await items.getByText('Which subcategory?').count()) { // asked, unless a known item is much like it
    await items.getByTestId('new-type-0').getByRole('button').first().click()
    await items.getByLabel('Subcategory').selectOption({ index: 1 })
  }
  await expect(items.getByTestId('item-card-save')).toBeEnabled()
  await items.getByTestId('item-card-save').click()
  const buy = page.getByTestId('purchase-card')
  await expect(buy).toContainText(fresh)
  await expect(page.getByTestId('card-total')).toContainText('₹46,000')
  expect(await count()).toBe(before)
  await page.screenshot({ path: `test-results/bill-purchase-${test.info().project.name}.png`, fullPage: true })
  await page.getByTestId('card-save').dblclick()
  await expect(page.getByTestId('scan-done')).toContainText('All done')
  expect(await count()).toBe(before + 1)
  await page.getByRole('button', { name: 'Back to the list' }).click()
  await expect(page.getByTestId('waiting-row').filter({ hasText: supplier })).toHaveCount(0)
})

test('text of any AI, pasted or shared from its app', async ({ page }) => {
  let got = ''
  await page.route('**/agent/photo', async (r) => { got = (r.request().postDataJSON() as { text: string }).text; await r.fulfill({ json: { steps: [], known: [], message: 'No items were found in this text.' } }) })
  await page.goto('/purchase/scan-draft')
  await page.getByTestId('scan-paste').click()
  await page.getByTestId('scan-text').fill('Supplier: Sri Traders\nSugar 50 kg, 20 bags, 2100')
  await noSideways(page)
  await page.screenshot({ path: `test-results/paste-${test.info().project.name}.png`, fullPage: true })
  await page.getByTestId('scan-read').click()
  await expect(page.getByTestId('scan-message')).toContainText('No items were found')
  expect(got).toContain('20 bags')

  // Share → Harisree: what the service worker kept is opened once.
  const share = (body: string) => page.evaluate(async (t) => { const c = await caches.open('shared'); await c.put('/shared/text', new Response(t)); await c.put('/shared/at', new Response(String(Date.now()))) }, body)
  await share('Rice 10 bags 1500')
  await page.goto('/purchase/scan-draft?shared=1')
  await expect(page.getByTestId('scan-text')).toHaveValue('Rice 10 bags 1500')
  await page.goto('/purchase/scan-draft?shared=1')
  await expect(page.getByTestId('scan-message')).toContainText('Nothing arrived')
})

test('a bill from a new supplier: added on the form, without leaving it', async ({ page }) => {
  const maker = `MURUGAN ${tag}${test.info().project.name.slice(0, 1).toUpperCase()}`, before = await count()
  const r = await callTool(API, key, 'prepare_bill', { bills: [{ kind: 'purchase', supplier: maker, date: null, lines: [{ item: known, qty: 3, unit: 'bag', buy: 2100, buy_basis: 'per_unit', sell: 2200, sell_basis: 'per_unit', unclear: [] }] }] })
  expect(r.bad, r.text).toBe(false)
  await page.goto('/waiting')
  await page.getByTestId('waiting-row').filter({ hasText: maker }).click()
  await page.getByTestId('card-new-supplier').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Add supplier' }).click()
  await expect(page.getByTestId('card-new-supplier')).toHaveCount(0)
  await expect(page.getByTestId('orb')).toHaveCount(0) // nothing lies over Save
  await expect(page.getByTestId('card-save')).toBeEnabled()
  await page.getByTestId('card-save').click()
  await expect(page.getByTestId('scan-done')).toContainText('All done')
  expect(await count()).toBe(before + 1)
})

test('a delete asked by an AI tool waits: Keep it changes nothing, Delete removes it', async ({ page }) => {
  const name = `GONER ${tag}${test.info().project.name.slice(0, 1).toUpperCase()}`
  await call(`/v1/businesses/${s.businessId}/suppliers`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ name, phone: null }) })
  const there = async () => JSON.stringify(await call(`/v1/businesses/${s.businessId}/suppliers`, { token: s.owner.access })).includes(name)
  const r = await callTool(API, key, 'delete_supplier', { supplier: name })
  expect(r.bad, r.text).toBe(false)
  expect(await there()).toBe(true)
  await page.goto('/waiting')
  await page.getByTestId('waiting-row').filter({ hasText: name }).click()
  const card = page.getByTestId('change-card')
  await expect(card).toContainText('cannot be undone')
  await expect(card.getByTestId('change-card-save')).toHaveText('Delete')
  await expect(card.getByRole('button', { name: 'Keep it' })).toBeVisible()
  await noSideways(page)
  await page.screenshot({ path: `test-results/delete-${test.info().project.name}.png`, fullPage: true })
  await card.getByTestId('change-card-save').click()
  await expect.poll(there).toBe(false)
})
