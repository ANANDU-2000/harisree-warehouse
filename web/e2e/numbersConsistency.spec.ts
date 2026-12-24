import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

/**
 * After EVERY stock / purchase / catalog write, every surface that shows the same quantity must agree:
 * stock list rows, stock totals, alert chips, item detail, Home overview, trade dashboard snapshot,
 * trade reports and the owner dashboard. API level (no UI) so a failure names the exact surface.
 */
let s: Seeded
test.beforeAll(async () => { s = await seed() })
const uniq = (p: string) => `${p} ${Math.random().toString(36).slice(2, 7)}`.toUpperCase()
const B = () => `/v1/businesses/${s.businessId}`
const t = () => s.owner.access
const RANGE = 'from=2020-01-01&to=2099-01-01'
const API = `http://127.0.0.1:${8010 + Number(process.env.E2E_SLOT ?? 0)}`

type Summary = { not_counted: number; total_items: number; low_stock: number; critical_stock: number; out_of_stock: number; active_out_of_stock: number }
type StockRow = { id: string; current_stock: string | number }
type HomeOverview = {
  home_operational: { stock_status_counts: { all: number; low: number; critical: number; out: number } }
  stock_in_hand: { item_count: number }
  summary: { deals: number; total_qty: number }
}
type TradeSummary = { deals: number; total_qty: number }
type Snapshot = { summary: TradeSummary }
type OwnerDash = { stock: { low_count: number; out_count: number } }
type TradeItemRow = { catalog_item_id: string | null; total_qty: number }

async function raw(path: string, init: RequestInit = {}, ip = '10.250.9.9') {
  return fetch(API + path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t()}`, 'X-Forwarded-For': ip } })
}

const names = new Map<string, string>()
const track = <T extends { itemId: string; itemName: string }>(ref: T): T => { names.set(ref.itemId, ref.itemName); return ref }

async function snap(itemId: string) {
  const detail = await call<{ current_stock: string | number }>(`${B()}/stock/${itemId}`, { token: t() }).catch(() => null)
  const list = await call<{ items: StockRow[]; total: number }>(`${B()}/stock/list?per_page=2000`, { token: t() })
  const bundle = await call<{ list: { total: number; items: StockRow[] }; status_counts: Summary }>(`${B()}/stock/shell-bundle?per_page=200&q=${encodeURIComponent(names.get(itemId) ?? '')}`, { token: t() })
  const sum = await call<Summary>(`${B()}/stock/alerts/summary`, { token: t() })
  const home = await call<HomeOverview>(`${B()}/reports/home-overview?${RANGE}&compact=true&shell_bundle=true`, { token: t() })
  const snapshot = await call<Snapshot>(`${B()}/reports/trade-dashboard-snapshot?${RANGE}`, { token: t() })
  const tsum = await call<TradeSummary>(`${B()}/reports/trade-summary?${RANGE}`, { token: t() })
  const owner = await call<OwnerDash>(`${B()}/owner/dashboard`, { token: t() })
  const titems = await call<TradeItemRow[]>(`${B()}/reports/trade-items?${RANGE}`, { token: t() })
  const row = list.items.find((r) => r.id === itemId)
  const filt = async (status: string) => (await call<{ total: number }>(`${B()}/stock/list?per_page=1&status=${status}`, { token: t() })).total
  return {
    filtered: { out: await filt('out'), low: await filt('low'), critical: await filt('critical'), notCounted: await filt('not_counted') },
    notCounted: sum.not_counted,
    detailQty: detail ? Number(detail.current_stock) : null,
    listQty: row ? Number(row.current_stock) : null,
    bundleQty: bundle.list.items.find((r) => r.id === itemId) ? Number(bundle.list.items.find((r) => r.id === itemId)!.current_stock) : null,
    listTotal: list.total,
    listSum: list.items.reduce((a, r) => a + Number(r.current_stock), 0),
    bundleTotal: bundle.list.total,
    bundleChips: bundle.status_counts,
    sum,
    home: home.home_operational.stock_status_counts,
    homeItemCount: home.stock_in_hand.item_count,
    homeDeals: home.summary.deals,
    homeQty: home.summary.total_qty,
    snapDeals: snapshot.summary.deals,
    snapQty: snapshot.summary.total_qty,
    reportDeals: tsum.deals,
    reportQty: tsum.total_qty,
    owner: owner.stock,
    reportItemQty: titems.filter((r) => r.catalog_item_id === itemId).reduce((a, r) => a + Number(r.total_qty), 0),
  }
}
type Snap = Awaited<ReturnType<typeof snap>>

/** Every pair of surfaces that must show the same number. `qty` is the expected on-hand (null = item gone). */
function agree(x: Snap, step: string, qty: number | null, purchasedQty?: number) {
  const m = (what: string) => `${step}: ${what}`
  expect(x.detailQty, m('item detail qty')).toBe(qty)
  expect(x.listQty, m('stock list row qty')).toBe(qty)
  expect(x.bundleQty, m('stock shell-bundle row qty')).toBe(qty)
  expect(x.listTotal, m('list total == alert summary total_items')).toBe(x.sum.total_items)
  expect(x.bundleTotal, m('shell-bundle search total (item filter)')).toBe(qty === null ? 0 : 1)
  expect(x.bundleChips.total_items, m('shell-bundle chips total')).toBe(x.sum.total_items)
  expect(x.bundleChips.active_out_of_stock, m('shell-bundle chips out')).toBe(x.sum.active_out_of_stock)
  expect(x.bundleChips.low_stock, m('shell-bundle chips low')).toBe(x.sum.low_stock)
  expect(x.bundleChips.critical_stock, m('shell-bundle chips critical')).toBe(x.sum.critical_stock)
  expect(x.filtered.out, m('stock list Out filter == chip')).toBe(x.sum.active_out_of_stock)
  expect(x.filtered.low, m('stock list Low filter == low + critical')).toBe(x.sum.low_stock + x.sum.critical_stock)
  expect(x.filtered.critical, m('stock list Critical filter == chip')).toBe(x.sum.critical_stock)
  expect(x.filtered.notCounted, m('stock list Not-counted filter == chip')).toBe(x.notCounted)
  expect(x.home.all, m('home all == stock total')).toBe(x.sum.total_items)
  expect(x.home.out, m('home out == stock out')).toBe(x.sum.active_out_of_stock)
  expect(x.home.low, m('home low == stock low')).toBe(x.sum.low_stock)
  expect(x.home.critical, m('home critical == stock critical')).toBe(x.sum.critical_stock)
  expect(x.homeItemCount, m('home stock-in-hand item count == stock total')).toBe(x.sum.total_items)
  expect(x.owner.out_count, m('owner dashboard out == stock out')).toBe(x.sum.active_out_of_stock)
  expect(x.owner.low_count, m('owner dashboard low == stock low+critical')).toBe(x.sum.low_stock + x.sum.critical_stock)
  expect(x.homeDeals, m('home deals == trade-summary deals')).toBe(x.reportDeals)
  expect(x.snapDeals, m('snapshot deals == trade-summary deals')).toBe(x.reportDeals)
  expect(x.homeQty, m('home purchased qty == trade-summary qty')).toBeCloseTo(x.reportQty, 3)
  expect(x.snapQty, m('snapshot purchased qty == trade-summary qty')).toBeCloseTo(x.reportQty, 3)
  if (purchasedQty !== undefined) expect(x.reportItemQty, m('trade-items report qty for the item')).toBeCloseTo(purchasedQty, 3)
}

async function stocked(qty: number) {
  const ref = track(await createSupplierAndItem(s, uniq('NC Sup'), uniq('NC ITEM')))
  const p = await createPurchase(s, ref, { qty })
  const url = `${B()}/trade-purchases/${p.id}`
  const full = await call<{ lines: { id: string; qty: string }[] }>(url, { token: t() })
  await call(`${url}/dispatch`, { method: 'POST', token: t(), body: '{}' })
  await call(`${url}/arrive`, { method: 'POST', token: t(), body: '{}' })
  await call(`${url}/verify`, { method: 'POST', token: t(), body: JSON.stringify({ lines: full.lines.map((l) => ({ line_id: l.id, received_qty: l.qty })) }) })
  const cur = await call<{ delivery_status: string }>(url, { token: t() })
  if (cur.delivery_status !== 'stock_committed') await call(`${url}/commit-stock`, { method: 'POST', token: t() })
  return { ref, p, url }
}

let n = 0
const setStock = async (itemId: string, qty: number) => {
  const r = await raw(`${B()}/stock/${itemId}`, { method: 'PATCH', body: JSON.stringify({ new_qty: qty, adjustment_type: 'manual', reason: 'consistency', idempotency_key: `nc-${Date.now()}-${n++}` }) }, `10.250.8.${1 + (n % 200)}`)
  expect(r.status, await r.clone().text()).toBeLessThan(300)
}

test('manual system-stock set: every surface follows each change', async () => {
  const w = await stocked(10)
  agree(await snap(w.ref.itemId), 'after deliver', 10, 10)
  await setStock(w.ref.itemId, 3)
  agree(await snap(w.ref.itemId), 'set 3', 3, 10)
  await setStock(w.ref.itemId, 0)
  agree(await snap(w.ref.itemId), 'set 0', 0, 10)
  await setStock(w.ref.itemId, 25)
  agree(await snap(w.ref.itemId), 'set 25', 25, 10)
})

test('physical count and physical-update: counts never desync the numbers', async () => {
  const w = await stocked(8)
  const r = await raw(`${B()}/stock/${w.ref.itemId}/physical-count`, { method: 'POST', body: JSON.stringify({ counted_qty: 5, notes: 'floor count', idempotency_key: `pc-${Date.now()}` }) }, '10.250.7.1')
  expect(r.status, await r.clone().text()).toBeLessThan(300)
  const afterCount = await snap(w.ref.itemId)
  // physical-count is observation only: system stock stays authoritative and identical everywhere
  agree(afterCount, 'physical count (observation)', 8, 8)
  const u = await raw(`${B()}/stock/${w.ref.itemId}/physical-update`, { method: 'POST', body: JSON.stringify({ counted_qty: 6, adjustment_type: 'correction', reason: 'recount', idempotency_key: `pu-${Date.now()}` }) }, '10.250.7.2')
  expect(u.status, await u.clone().text()).toBeLessThan(300)
  agree(await snap(w.ref.itemId), 'physical update to 6', 6, 8)
})

test('purchase deliver, edit qty, cancel, delete: stock + report numbers follow', async () => {
  const w = await stocked(12)
  agree(await snap(w.ref.itemId), 'delivered 12', 12, 12)
  const cur = await call<{ supplier_id: string; purchase_date: string; lines: Record<string, unknown>[] }>(w.url, { token: t() })
  const put = await raw(w.url, { method: 'PUT', body: JSON.stringify({ supplier_id: cur.supplier_id, purchase_date: cur.purchase_date, lines: cur.lines.map((l) => ({ ...l, qty: '5' })) }) }, '10.250.6.1')
  const afterEdit = await snap(w.ref.itemId)
  if (put.status < 300) agree(afterEdit, 'edit delivered purchase qty to 5', 5, 5)
  else agree(afterEdit, `edit refused (${put.status})`, 12, 12)
  const qtyNow = afterEdit.detailQty!
  const c = await raw(`${w.url}/cancel`, { method: 'POST' }, '10.250.6.2')
  expect(c.status, await c.clone().text()).toBeLessThan(300)
  agree(await snap(w.ref.itemId), 'cancelled', 0, 0)
  expect(qtyNow).toBeGreaterThanOrEqual(0)
  const d = await raw(w.url, { method: 'DELETE' }, '10.250.6.3')
  expect([200, 204, 404, 409]).toContain(d.status)
  agree(await snap(w.ref.itemId), 'deleted', 0, 0)
})

test('delete purchase right after manual stock edit: numbers consistent, never negative', async () => {
  const w = await stocked(6)
  await setStock(w.ref.itemId, 2)
  agree(await snap(w.ref.itemId), 'manual 2', 2, 6)
  const d = await raw(w.url, { method: 'DELETE' }, '10.250.5.1')
  expect(d.status, await d.clone().text()).toBe(204)
  const after = await snap(w.ref.itemId)
  expect(after.detailQty!).toBeGreaterThanOrEqual(0)
  agree(after, 'purchase deleted after manual edit', after.detailQty, 0)
})

test('pending purchase create and delete moves Home/report purchase numbers and back', async () => {
  const ref = track(await createSupplierAndItem(s, uniq('NC Pend'), uniq('NC PEND')))
  const a = await snap(ref.itemId)
  const p = await createPurchase(s, ref, { qty: 4 })
  const b = await snap(ref.itemId)
  agree(b, 'pending created', 0, 4)
  expect(b.reportDeals).toBe(a.reportDeals + 1)
  const d = await raw(`${B()}/trade-purchases/${p.id}`, { method: 'DELETE' }, '10.250.4.1')
  expect(d.status).toBe(204)
  const c = await snap(ref.itemId)
  agree(c, 'pending deleted', 0, 0)
  expect(c.reportDeals).toBe(a.reportDeals)
  expect(c.reportQty).toBeCloseTo(a.reportQty, 3)
})

test('edit catalog item unit/rate then stock edit: still consistent', async () => {
  const w = await stocked(9)
  const r = await raw(`${B()}/catalog-items/${w.ref.itemId}`, { method: 'PATCH', body: JSON.stringify({ default_landing_cost: '3100', reorder_level: '20' }) }, '10.250.3.1')
  expect(r.status, await r.clone().text()).toBeLessThan(300)
  const x = await snap(w.ref.itemId)
  agree(x, 'item edited (reorder 20)', 9, 9)
  // 9 on hand with reorder 20 is below half the reorder level: it must now be counted critical/low on every surface
  expect(x.sum.critical_stock + x.sum.low_stock).toBeGreaterThan(0)
  await setStock(w.ref.itemId, 30)
  agree(await snap(w.ref.itemId), 'stock above reorder', 30, 9)
})

test('delete and archive catalog items: totals and chips drop the item everywhere', async () => {
  const w = await stocked(4)
  const before = await snap(w.ref.itemId)
  agree(before, 'before delete', 4, 4)
  const r = await raw(`${B()}/catalog-items/${w.ref.itemId}`, { method: 'DELETE' }, '10.250.2.1')
  if (r.status === 204) {
    const after = await snap(w.ref.itemId)
    agree(after, 'catalog item deleted', null)
    expect(after.sum.total_items).toBe(before.sum.total_items - 1)
  } else {
    expect([400, 409, 422], `delete status ${r.status}`).toContain(r.status)
  }

  const a = await stocked(3)
  const b4 = await snap(a.ref.itemId)
  const ar = await raw(`${B()}/catalog/items/bulk-archive`, { method: 'POST', body: JSON.stringify({ item_ids: [a.ref.itemId] }) }, '10.250.2.2')
  if (ar.status === 204) {
    const after = await snap(a.ref.itemId)
    agree(after, 'catalog item archived', null)
    expect(after.sum.total_items).toBe(b4.sum.total_items - 1)
  }
})

test('item never purchased: manual stock up then to zero keeps chips, filters and Home in step', async () => {
  const ref = track(await createSupplierAndItem(s, uniq('NC Man'), uniq('NC MANUAL')))
  agree(await snap(ref.itemId), 'fresh item', 0)
  await setStock(ref.itemId, 10)
  agree(await snap(ref.itemId), 'manual 10', 10)
  await setStock(ref.itemId, 0)
  const z = await snap(ref.itemId)
  agree(z, 'manual back to 0', 0)
  // it was stocked by hand, so it is "out", not "not counted", on every surface
  const row = await call<{ stock_status: string }>(`${B()}/stock/${ref.itemId}`, { token: t() })
  expect(row.stock_status.toLowerCase()).toBe('out')
  const out = await call<{ items: { id: string }[] }>(`${B()}/stock/list?per_page=2000&status=out`, { token: t() })
  expect(out.items.some((r) => r.id === ref.itemId), 'hand-stocked item then emptied appears under Out filter').toBe(true)
})

test('reads racing a stock write never leave a stale number behind', async () => {
  test.setTimeout(120_000)
  const w = await stocked(10)
  for (let i = 0; i < 3; i++) {
    const target = 20 + i
    const readers = Array.from({ length: 3 }, () => snap(w.ref.itemId).catch(() => null))
    await setStock(w.ref.itemId, target)
    await Promise.all(readers)
    agree(await snap(w.ref.itemId), `after racing write ${i}`, target, 10)
  }
})
