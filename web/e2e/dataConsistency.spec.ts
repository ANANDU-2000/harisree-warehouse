import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })
const uniq = (p: string) => `${p} ${Math.random().toString(36).slice(2, 7)}`.toUpperCase()
const B = () => `/v1/businesses/${s.businessId}`
const t = () => s.owner.access

type Counts = { all: number; out: number }
async function snap(itemId: string) {
  const stock = await call<{ current_stock: string | number }>(`${B()}/stock/${itemId}`, { token: t() })
  const sum = await call<{ total_items: number; active_out_of_stock: number }>(`${B()}/stock/alerts/summary`, { token: t() })
  const home = await call<{ home_operational: { stock_status_counts: Counts; warehouse_alerts: Record<string, unknown> } }>(
    `${B()}/reports/home-overview?from=2020-01-01&to=2099-01-01&compact=true&shell_bundle=true`, { token: t() })
  return { qty: Number(stock.current_stock), total: sum.total_items, out: sum.active_out_of_stock, homeAll: home.home_operational.stock_status_counts.all, homeOut: home.home_operational.stock_status_counts.out, alerts: home.home_operational.warehouse_alerts }
}
const agree = (x: Awaited<ReturnType<typeof snap>>) => { expect(x.homeAll, 'home all == stock total').toBe(x.total); expect(x.homeOut, 'home out == stock out').toBe(x.out) }

async function stocked(qty: number) {
  const ref = await createSupplierAndItem(s, uniq('QA Sup'), uniq('QA ITEM'))
  const p = await createPurchase(s, ref, { qty })
  const url = `${B()}/trade-purchases/${p.id}`
  const full = await call<{ lines: { id: string; qty: string }[] }>(url, { token: t() })
  await call(`${url}/dispatch`, { method: 'POST', token: t(), body: '{}' })
  await call(`${url}/arrive`, { method: 'POST', token: t(), body: '{}' })
  await call(`${url}/verify`, { method: 'POST', token: t(), body: JSON.stringify({ lines: full.lines.map((l) => ({ line_id: l.id, received_qty: l.qty })) }) })
  const cur = await call<{ delivery_status: string }>(url, { token: t() })
  if (cur.delivery_status !== 'stock_committed') await call(`${url}/commit-stock`, { method: 'POST', token: t() })
  return { ref, p, url, qty }
}

test('delivered purchase: delete reverses stock and Home/Stock counts agree', async () => {
    const w = await stocked(7)
  const mid = await snap(w.ref.itemId)
  expect(mid.qty).toBe(7); agree(mid)
  await call(w.url, { method: 'DELETE', token: t() })
  const after = await snap(w.ref.itemId)
  expect(after.qty, 'stock after delete').toBe(0); agree(after)
})

test('delivered purchase: cancel reverses stock and counts agree', async () => {
  const w = await stocked(9)
  expect((await snap(w.ref.itemId)).qty).toBe(9)
  await call(`${w.url}/cancel`, { method: 'POST', token: t() })
  const after = await snap(w.ref.itemId)
  expect(after.qty, 'stock after cancel').toBe(0); agree(after)
})

test('owner zeroes mistaken stock by hand, then deletes the purchase: never negative', async () => {
  const w = await stocked(6)
  const r = await fetch(`http://127.0.0.1:8010${B()}/stock/${w.ref.itemId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t()}`, 'X-Forwarded-For': '10.250.1.1' },
    body: JSON.stringify({ new_qty: 0, reason: 'mistake', idempotency_key: `z-${Date.now()}` }),
  })
  expect(r.status, await r.clone().text()).toBeLessThan(300)
  expect((await snap(w.ref.itemId)).qty).toBe(0)
  const del = await fetch(`http://127.0.0.1:8010${w.url}`, { method: 'DELETE', headers: { Authorization: `Bearer ${t()}`, 'X-Forwarded-For': '10.250.1.1' } })
  expect(del.status, 'delete after manual removal must succeed').toBe(204)
  const after = await snap(w.ref.itemId)
  expect(after.qty).toBe(0); agree(after)
  const gone = await fetch(`http://127.0.0.1:8010${w.url}`, { headers: { Authorization: `Bearer ${t()}`, 'X-Forwarded-For': '10.250.1.1' } })
  const body = (await gone.json().catch(() => ({}))) as { status?: string }
  expect(gone.status === 404 || body.status === 'deleted').toBe(true)
})

test('owner lowers stock by hand to 2, then cancels the purchase: stock ends at 0, not negative', async () => {
  const w = await stocked(6)
  const r = await fetch(`http://127.0.0.1:8010${B()}/stock/${w.ref.itemId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t()}`, 'X-Forwarded-For': '10.250.1.2' },
    body: JSON.stringify({ new_qty: 2, reason: 'sold some', idempotency_key: `c-${Date.now()}` }),
  })
  expect(r.status, await r.clone().text()).toBeLessThan(300)
  const c = await fetch(`http://127.0.0.1:8010${w.url}/cancel`, { method: 'POST', headers: { Authorization: `Bearer ${t()}`, 'X-Forwarded-For': '10.250.1.2' } })
  expect(c.status, await c.clone().text()).toBe(200)
  const after = await snap(w.ref.itemId)
  expect(after.qty).toBe(0); agree(after)
})

test('edit a delivered purchase quantity: stock follows or edit is refused (no silent mismatch)', async () => {
  const w = await stocked(10)
  const cur = await call<{ supplier_id: string; purchase_date: string; lines: Record<string, unknown>[] }>(w.url, { token: t() })
  const lines = cur.lines.map((l) => ({ ...l, qty: '4' }))
  const r = await fetch(`http://127.0.0.1:8010${w.url}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t()}`, 'X-Forwarded-For': '10.250.1.3' },
    body: JSON.stringify({ supplier_id: cur.supplier_id, purchase_date: cur.purchase_date, lines }),
  })
  const after = await snap(w.ref.itemId)
  expect(r.status >= 400 || after.qty === 4, `PUT ${r.status}; stock ${after.qty}`).toBe(true)
  agree(after)
})

test('pending purchase: delete drops it from Home pending counts', async () => {
  const ref = await createSupplierAndItem(s, uniq('Pend'), uniq('PEND ITEM'))
  const a = await snap(ref.itemId)
  const p = await createPurchase(s, ref, { qty: 3 })
  const b = await snap(ref.itemId)
  expect(JSON.stringify(b.alerts)).not.toBe(JSON.stringify(a.alerts))
  await call(`${B()}/trade-purchases/${p.id}`, { method: 'DELETE', token: t() })
  const c = await snap(ref.itemId)
  expect(JSON.stringify(c.alerts), 'alerts back to before').toBe(JSON.stringify(a.alerts))
})

test('delete catalog item with stock: Home and Stock totals agree', async () => {
  const w = await stocked(4)
  const before = await snap(w.ref.itemId)
  const r = await fetch(`http://127.0.0.1:8010${B()}/catalog-items/${w.ref.itemId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${t()}`, 'X-Forwarded-For': '10.250.1.1' } })
  const sum = await call<{ total_items: number }>(`${B()}/stock/alerts/summary`, { token: t() })
  const home = await call<{ home_operational: { stock_status_counts: Counts } }>(`${B()}/reports/home-overview?from=2020-01-01&to=2099-01-01&compact=true&shell_bundle=true`, { token: t() })
  expect(home.home_operational.stock_status_counts.all).toBe(sum.total_items)
  if (r.status === 204) expect(sum.total_items).toBe(before.total - 1)
  else expect([409, 400, 422], `status ${r.status}`).toContain(r.status)
})

test('UI: delete a purchase from its page, Home and Stock show the new numbers at once (no stale cache)', async ({ page }) => {
  const ref = await createSupplierAndItem(s, uniq('UI Sup'), uniq('UI ITEM'))
  const p = await createPurchase(s, ref, { qty: 11 })
  await page.addInitScript((tk) => localStorage.setItem('hx.refresh', tk), s.owner.refresh)
  await page.goto('/home')
  await expect(page.getByTestId('home-kpis')).toBeVisible()
  const pending = page.getByTestId('kpi-Pending delivery').getByTestId('kpi-value')
  const before = Number(await pending.innerText())
  expect(before).toBeGreaterThan(0)
  await page.evaluate((id) => { history.pushState({}, '', `/purchase/detail/${id}`); dispatchEvent(new PopStateEvent('popstate')) }, p.id)
  await expect(page.getByTestId('purchase-detail')).toBeVisible()
  await page.getByRole('button', { name: 'More', exact: true }).first().click()
  await page.getByRole('menuitem', { name: 'Delete purchase' }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('Deleted', { exact: true })).toBeVisible()
  const api = await call<{ summary: { pending_delivery_count: number } }>(`${B()}/reports/home-overview?from=2020-01-01&to=2099-01-01&compact=true&shell_bundle=true`, { token: t() })
  expect(api.summary.pending_delivery_count, 'server says').toBe(before - 1)
  await page.evaluate(() => { history.pushState({}, '', '/home'); dispatchEvent(new PopStateEvent('popstate')) })
  await expect(page.getByTestId('home-kpis')).toBeVisible()
  await expect(pending).toHaveText(String(before - 1), { timeout: 5000 })
})
