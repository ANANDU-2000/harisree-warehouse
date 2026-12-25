/** Alerts by themselves: staff tell the owner, the owner's open app speaks it once, each kind has a switch. */
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
test.setTimeout(75_000)
test.beforeAll(async () => { s = await seed() })
const as = (page: Page, refresh: string) => page.addInitScript((t) => localStorage.setItem('hx.refresh', t), refresh)
const said = (page: Page) => page.evaluate(() => (window as unknown as { said: string[] }).said)
/** The phone's own voice, written down. Polling is made quick by moving the clock. */
const voice = async (page: Page) => {
  await page.addInitScript(() => {
    const w = window as unknown as { said: string[] }
    w.said = []
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { cancel() {}, getVoices: () => [], speak(u: SpeechSynthesisUtterance) { w.said.push(u.text); setTimeout(() => { u.onstart?.(new Event('start') as SpeechSynthesisEvent); u.onend?.(new Event('end') as SpeechSynthesisEvent) }, 20) } } })
  })
}
const day = (page: Page) => page.route('**/agent/alerts', async (r) => { // the server is silent at night; the test may run at any hour
  const res = await r.fetch(), d = await res.json() as { notifications: { title: string; say: unknown }[] }
  d.notifications = d.notifications.map((n) => ({ ...n, say: n.say ?? { en: `${n.title}.`, ml: n.title } }))
  await r.fulfill({ response: res, json: d })
})

test('staff tell the owner from the item page, and the owner hears it once', async ({ page, browser }) => {
  const ref = await createSupplierAndItem(s, `Al ${Date.now()}`)
  await as(page, s.owner.refresh); await voice(page); await day(page)
  const ready = page.waitForResponse('**/agent/alerts')
  await page.goto('/home')
  await ready
  const ctx = await browser.newContext({ viewport: page.viewportSize() })
  const st = await ctx.newPage()
  await as(st, s.staff.refresh)
  await st.goto(`/catalog/item/${ref.itemId}`)
  await st.getByTestId('tell-owner-open').click()
  await st.waitForTimeout(400)
  await st.screenshot({ path: `test-results/tell-${test.info().project.name}.png` })
  await st.getByTestId('tell-owner').getByRole('button', { name: 'It is finished' }).click()
  await expect(st.getByText('The owner is told')).toBeVisible()
  expect(await st.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await ctx.close()
  await expect.poll(() => said(page), { timeout: 45_000 }).toHaveLength(1)
  expect((await said(page))[0]).toMatch(/QA Staff.*It is finished/)
  await page.waitForTimeout(2000)
  expect(await said(page)).toHaveLength(1)
})

test('it waits while the owner types', async ({ page }) => {
  await as(page, s.owner.refresh); await voice(page); await day(page)
  const ready = page.waitForResponse('**/agent/alerts')
  await page.goto('/notifications')
  await ready
  const box = page.getByLabel('Search notifications')
  await box.fill('sug')
  await call(`/v1/businesses/${s.businessId}/agent/change-card/save`, { method: 'POST', token: s.staff.access, body: JSON.stringify({ action: 'tell_owner', draft: { message: `Van is here ${Date.now()}` } }) })
  await page.waitForResponse('**/agent/alerts', { timeout: 40_000 })
  await page.waitForTimeout(4000)
  expect(await said(page)).toHaveLength(0)
  await box.blur()
  await expect.poll(() => said(page), { timeout: 8000 }).toHaveLength(1)
})

test('each kind has a switch that is kept on the server', async ({ page }) => {
  await as(page, s.owner.refresh)
  await page.goto('/settings?part=Notifications')
  const sw = page.getByTestId('alert-goods')
  await expect(sw).toBeChecked()
  await sw.click()
  await expect(sw).not.toBeChecked()
  await page.screenshot({ path: `test-results/choices-${test.info().project.name}.png`, fullPage: true })
  await page.reload()
  await expect(page.getByTestId('alert-goods')).not.toBeChecked()
  await expect(page.getByTestId('alert-speak')).toBeChecked()
  await page.getByTestId('alert-goods').click()
  await expect(page.getByTestId('alert-goods')).toBeChecked()
})
