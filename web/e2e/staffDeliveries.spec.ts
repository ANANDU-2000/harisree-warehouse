import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, getPurchase, seed, type Seeded } from './seed'

let s: Seeded
let tag: string
let a: { id: string; human_id: string }
let b2: { id: string; human_id: string }
const bp = () => `/v1/businesses/${s.businessId}/trade-purchases`

test.beforeAll(async () => {
  s = await seed()
  tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  const ref = await createSupplierAndItem(s, `RECV TRADERS ${tag}`, `RICE ${tag} 25KG`)
  a = await createPurchase(s, ref, { qty: 10 })
  b2 = await createPurchase(s, ref, { qty: 4 })
  await call(`${bp()}/${a.id}/dispatch`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${bp()}/${b2.id}/dispatch`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${bp()}/${b2.id}/arrive`, { method: 'POST', token: s.owner.access, body: '{}' })
})

test.beforeEach(async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.staff.refresh)
})

test('staff sees dispatched and arrived bills in their sections, then receives one', async ({ page }) => {
  await page.goto('/staff/deliveries')
  await expect(page.getByTestId('staff-deliveries-page')).toBeVisible()
  const sections = page.getByTestId('staff-delivery-section')
  await expect(sections.filter({ hasText: 'To receive (' })).toContainText(a.human_id)
  await expect(sections.filter({ hasText: 'Arrived (' })).toContainText(b2.human_id)
  await page.getByTestId('staff-delivery-tile').filter({ hasText: a.human_id }).click()
  await expect(page.getByTestId('receive-human-id')).toHaveText(a.human_id)
  const line = page.getByTestId('receive-line').first()
  await expect(line.getByLabel(/Received/)).toHaveValue('10')
  await line.getByLabel(/Damaged/).fill('11')
  await page.getByRole('button', { name: 'Receive', exact: true }).click()
  await expect(page.getByText('Damaged cannot be more than received')).toBeVisible()
  await line.getByLabel(/Damaged/).fill('2')
  await page.getByRole('button', { name: 'Receive', exact: true }).click()
  await expect(page).toHaveURL(/\/staff\/deliveries$/)
  await expect.poll(async () => (await getPurchase(s, a.id)).delivery_status).toBe('stock_committed')
  await expect(page.getByTestId('staff-delivery-tile').filter({ hasText: a.human_id })).toHaveCount(0)
})

test('a committed bill shows the already-committed state', async ({ page }) => {
  await call(`${bp()}/${b2.id}/verify`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ lines: (await call<{ lines: { id: string; qty: string }[] }>(`${bp()}/${b2.id}`, { token: s.owner.access })).lines.map((l) => ({ line_id: l.id, received_qty: l.qty })) }) })
  await page.goto(`/staff/receive/${b2.id}`)
  await expect(page.getByText('Already received')).toBeVisible()
})
