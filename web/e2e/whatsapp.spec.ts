/** WhatsApp on a bill: one tap sends the PDF, staff never get prices, and what the owner sets up in Settings, Connections. */
import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })
const as = (page: import('@playwright/test').Page, refresh: string) => page.addInitScript((t) => localStorage.setItem('hx.refresh', t), refresh)
const noSideways = async (page: import('@playwright/test').Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const uniq = (n: string) => `${n} ${Math.random().toString(36).slice(2, 6).toUpperCase()}`
const phone = async (page: import('@playwright/test').Page, on: boolean) => page.addInitScript((touch) => {
  const w = window as unknown as { shared: { name: string; text: string }[]; opened: string[]; deny?: boolean }
  w.shared = []; w.opened = []
  window.open = (u) => { w.opened.push(String(u)); return null }
  const mm = window.matchMedia.bind(window)
  window.matchMedia = (q) => (q.includes('coarse') ? ({ ...mm(q), matches: touch, addEventListener() {}, removeEventListener() {} } as MediaQueryList) : mm(q))
  Object.defineProperty(Navigator.prototype, 'canShare', { configurable: true, value: () => touch })
  Object.defineProperty(Navigator.prototype, 'share', { configurable: true, value: async (d: { files: File[] }) => { if (w.deny) { w.deny = false; throw new DOMException('x', 'NotAllowedError') } w.shared.push({ name: d.files[0]!.name, text: await d.files[0]!.text() }) } })
}, on)
const shared = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as { shared: { name: string; text: string }[] }).shared)

test('the phone share screen opens with the right PDF for each person', async ({ page }) => {
  await as(page, s.owner.refresh); await phone(page, true)
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Wa Supplier')))
  await page.goto(`/purchase/detail/${p.id}`)
  const card = page.getByTestId('whatsapp-card')
  await card.scrollIntoViewIfNeeded()
  await noSideways(page)
  await page.screenshot({ path: `test-results/wa-bill-${test.info().project.name}.png`, fullPage: true })
  await card.getByTestId('whatsapp-supplier').click()
  await expect.poll(async () => (await shared(page)).length).toBe(1)
  await page.evaluate(() => { (window as unknown as { deny: boolean }).deny = true })
  await card.getByTestId('whatsapp-staff').click()
  await expect(page.getByText('Tap once more')).toBeVisible()
  await card.getByTestId('whatsapp-staff').click()
  await expect.poll(async () => (await shared(page)).length).toBe(2)
  const [sup, staff] = await shared(page)
  expect(sup!.name).toMatch(/^PO_/); expect(sup!.text).toContain('FINAL TOTAL')
  expect(staff!.name).toMatch(/^ORDER_/); expect(staff!.text).not.toMatch(/\([^)]*(Rs\.|TOTAL|Rate|Due|Payment)[^)]*\) Tj/)
})

test('on a computer the PDF is saved and the supplier chat opens', async ({ page }) => {
  await as(page, s.owner.refresh); await phone(page, false)
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Wa Desk')))
  await page.goto(`/purchase/detail/${p.id}`)
  const dl = page.waitForEvent('download')
  await page.getByTestId('whatsapp-supplier').click()
  expect((await dl).suggestedFilename()).toMatch(/^PO_.*\.pdf$/)
  await expect.poll(() => page.evaluate(() => (window as unknown as { opened: string[] }).opened[0] ?? '')).toContain('https://wa.me/919876501234?text=')
})

test('staff see one button and send no prices', async ({ page }) => {
  await as(page, s.staff.refresh); await phone(page, true)
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Wa Staff')))
  await page.goto(`/purchase/detail/${p.id}`)
  await expect(page.getByTestId('whatsapp-supplier')).toHaveCount(0)
  await page.getByTestId('whatsapp-staff').click()
  await expect.poll(async () => (await shared(page)).length).toBe(1)
  expect((await shared(page))[0]!.text).not.toMatch(/\([^)]*(Rs\.|TOTAL|Rate|Due|Payment)[^)]*\) Tj/)
  await page.goto('/settings/credentials')
  await expect(page.getByTestId('whatsapp-keys')).toHaveCount(0)
})

test('Connections: wrong keys are refused in plain words, then set, a person is chosen after a yes, and a new order waits for them', async ({ page }) => {
  const own = await seed()
  await as(page, own.owner.refresh)
  await page.goto('/settings/credentials')
  await expect(page.getByTestId('whatsapp-state')).toHaveText('Not set up')
  await page.getByLabel('Phone number ID').fill('+91 98765')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('only digits')
  await page.getByLabel('Access key').fill('EAAinvented_key_for_the_test_1234')
  await page.getByLabel('Phone number ID').fill('109876543210')
  await page.getByLabel('App secret').fill('0123456789abcdef0123456789abcdef')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByTestId('whatsapp-state')).toContainText('ends with 1234')
  await expect(page.locator('body')).not.toContainText('EAAinvented')
  await page.getByTestId('whatsapp-steps').locator('summary').click()
  await expect(page.getByTestId('whatsapp-steps')).toContainText('/v1/whatsapp/webhook/')
  await noSideways(page)
  await page.screenshot({ path: `test-results/connections-${test.info().project.name}.png`, fullPage: true })
  const on = page.getByRole('checkbox', { name: /QA Staff/ })
  await on.click()
  await page.getByRole('button', { name: 'Yes, agreed' }).click()
  await expect(on).toBeChecked()
  const p = await createPurchase(own, await createSupplierAndItem(own, uniq('Wa Auto')))
  await page.goto(`/purchase/detail/${p.id}`)
  await expect(page.getByTestId('whatsapp-people')).toContainText('Goes out in a minute')
  await call(`/v1/businesses/${own.businessId}/connections/whatsapp`, { method: 'DELETE', token: own.owner.access })
})

test('what happened to each message, Send again, and Tell them', async ({ page }) => {
  await as(page, s.owner.refresh)
  const p = await createPurchase(s, await createSupplierAndItem(s, uniq('Wa State')))
  const at = new Date().toISOString()
  let state = { on: true, ready: true, tell: 'changed' as string | null, people: [
    { id: '1', name: 'Anil', status: 'read', say: null, at }, { id: '2', name: 'Biju Thomas of the back store', status: 'failed', say: 'This number is not on WhatsApp, or the person must update WhatsApp.', at }] }
  await page.route('**/whatsapp/orders/**', (r) => {
    const u = r.request().url()
    if (u.endsWith('/again/2')) state = { ...state, people: [state.people[0]!, { ...state.people[1]!, status: 'waiting', say: null as unknown as string }] }
    if (u.endsWith('/tell')) state = { ...state, tell: null }
    return r.fulfill({ json: state })
  })
  await page.goto(`/purchase/detail/${p.id}`)
  const list = page.getByTestId('whatsapp-people')
  await expect(list).toContainText('Seen')
  await expect(list).toContainText('not on WhatsApp')
  await noSideways(page)
  await page.screenshot({ path: `test-results/wa-state-${test.info().project.name}.png`, fullPage: true })
  await list.getByRole('button', { name: 'Send again' }).click()
  await expect(list).toContainText('Goes out in a minute')
  await page.getByTestId('whatsapp-tell').getByRole('button', { name: 'Tell them' }).click()
  await expect(page.getByTestId('whatsapp-tell')).toHaveCount(0)
})
