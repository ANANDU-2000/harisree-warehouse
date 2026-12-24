/**
 * Stock list domain — ports of core/providers/stock_list_providers.dart (StockListQuery, StockOperationalFilters,
 * status counts), features/stock/stock_period_utils.dart (client filter + operational sort),
 * widgets/stock_row_metrics.dart, core/utils/unit_utils.dart (formatStockQtyForUnit),
 * operational_stock_filter_sheet.dart (stockActiveFilterSummary), stock_warehouse_filter_sheet.dart (countWarehouseActiveFilters).
 */
import { api, bizPath } from '@/api/client'
import { homePeriodRange, ymd, type HomePeriod } from '@/features/home/homeData'

export type Obj = Record<string, unknown>
export type StockStatus = 'all' | 'low' | 'critical' | 'out' | 'shortage' | 'not_counted'
export type StockSort = 'name' | 'stock_asc' | 'stock_desc' | 'recent'
export type DeliveryFilter = 'all' | 'pending' | 'delivered'
export type DeliveryIndicator = 'none' | 'pending' | 'delivered'

export interface StockListQuery {
  page: number
  perPage: number
  q: string
  category: string
  subcategory: string
  /** Client-side filter on supplier_name (API has no supplier param). */
  supplier: string
  status: StockStatus
  sort: StockSort
  includePeriod: boolean
  periodStart: string
  periodEnd: string
  purchasedInPeriod: boolean
}
export interface StockOperationalFilters {
  missingBarcodeOnly: boolean
  missingItemCodeOnly: boolean
  reorderOnly: boolean
  evictionOnly: boolean
  purchasedInPeriodOnly: boolean
  unit: string
}
export const EMPTY_OP: StockOperationalFilters = { missingBarcodeOnly: false, missingItemCodeOnly: false, reorderOnly: false, evictionOnly: false, purchasedInPeriodOnly: false, unit: '' }

/** stock_page bootstrap: perPage 50, sort recent, includePeriod true, period from stockPagePeriodProvider. */
export function initialStockQuery(period: HomePeriod, routeStatus: string | null, now = new Date()): StockListQuery {
  const { periodStart, periodEnd } = stockPeriodStrings(period, now)
  return {
    page: 1, perPage: 50, q: '', category: '', subcategory: '', supplier: '',
    status: statusFromRoute(routeStatus), sort: 'recent',
    includePeriod: true, periodStart, periodEnd, purchasedInPeriod: false,
  }
}
/** `?status=` route param: out→out, low|shortage→shortage, else all. */
export function statusFromRoute(s: string | null): StockStatus {
  const v = (s ?? '').trim().toLowerCase()
  if (v === 'out') return 'out'
  if (v === 'low' || v === 'shortage') return 'shortage'
  return 'all'
}
/** applyStockPagePeriod: start = range.start, end = range.end − 1 day. */
export function stockPeriodStrings(p: HomePeriod, now = new Date()) {
  const r = homePeriodRange(p, now)
  const endInclusive = new Date(r.end)
  endInclusive.setDate(endInclusive.getDate() - 1)
  return { periodStart: ymd(r.start), periodEnd: ymd(endInclusive) }
}

/** _StockPeriodSheet options. */
export const STOCK_PERIOD_OPTIONS: [HomePeriod, string, string][] = [
  ['today', 'Today', 'Bought today'],
  ['week', 'This Week', 'Last 7 days'],
  ['month', 'This Month', 'Last 30 days'],
  ['year', 'This Year', 'From Jan 1'],
  ['allTime', 'All Time', 'Full history'],
]
/** StockOperationalTopBar._periodLabel (badge). */
export const PERIOD_BADGE: Record<HomePeriod, string> = { today: 'Today', week: 'Week', month: 'Month', year: 'Year', allTime: 'All', custom: 'Custom' }

/* ---------------- API ---------------- */

/** Query params shared by hexa_api_stock.listStock / fetchStockShellBundle. */
export function stockQueryParams(q: StockListQuery, op: StockOperationalFilters, page = q.page) {
  const p: Record<string, string | number | boolean> = {
    page, per_page: q.perPage, q: q.q, category: q.category, subcategory: q.subcategory, status: q.status, sort: q.sort,
  }
  if (q.includePeriod) p.include_period = true
  if (q.purchasedInPeriod || op.purchasedInPeriodOnly) p.purchased_in_period = true
  if (op.missingBarcodeOnly) p.missing_barcode = true
  if (op.missingItemCodeOnly) p.missing_item_code = true
  if (op.reorderOnly) p.reorder_only = true
  if (op.unit.trim()) p.unit = op.unit.trim()
  if (q.periodStart) { p.period_start = q.periodStart; p.date_from = q.periodStart }
  if (q.periodEnd) { p.period_end = q.periodEnd; p.date_to = q.periodEnd }
  return p
}
export interface StockListPage { items: Obj[]; total: number; page: number; per_page: number }
export interface StockShellBundle { list: StockListPage; status_counts: Obj; delivery_counts: { pending?: number; delivered?: number }; audit_recent: Obj[] }

export const fetchStockShellBundle = (bid: string, q: StockListQuery, op: StockOperationalFilters, signal?: AbortSignal) =>
  api<StockShellBundle>(bizPath(bid, '/stock/shell-bundle'), { query: { ...stockQueryParams(q, op, 1), audit_limit: 12 }, signal })
export const listStock = (bid: string, q: StockListQuery, op: StockOperationalFilters, page: number, signal?: AbortSignal) =>
  api<StockListPage>(bizPath(bid, '/stock/list'), { query: { ...stockQueryParams(q, op, page), include_ledger: false }, signal })
export const stockItemActivity = (bid: string, itemId: string) =>
  api<{ activity?: Obj[] }>(bizPath(bid, `/stock/${itemId}/activity`), { query: { limit: 50 } })
export const categoryTypesIndex = (bid: string) => api<Obj[]>(bizPath(bid, '/category-types-index'))

/* ---------------- status counts ---------------- */

export type StatusCounts = Record<'all' | 'low' | 'critical' | 'out' | 'not_counted' | 'missing_code' | 'missing_barcode', number>
const n = (v: unknown) => { const x = typeof v === 'number' ? v : Number(v); return Number.isFinite(x) ? x : 0 }
const nn = (v: unknown): number | null => { if (v == null || v === '') return null; const x = typeof v === 'number' ? v : Number(v); return Number.isFinite(x) ? x : null }

/** _stockStatusCountsFromAlertsSummary. */
export function statusCountsFromSummary(s: Obj, allTotal?: number): StatusCounts {
  const out = nn(s.active_out_of_stock) ?? nn(s.out_of_stock) ?? 0
  return {
    all: allTotal ?? n(s.total_items), low: n(s.low_stock), critical: n(s.critical_stock), out,
    not_counted: n(s.not_counted), missing_code: n(s.missing_item_code), missing_barcode: n(s.missing_barcode),
  }
}
/** stockListHasScopedFilters + stockNeedsScopedStatusTotals. */
export const hasScopedFilters = (q: StockListQuery, op: StockOperationalFilters) =>
  !!q.q.trim() || !!q.category.trim() || !!q.supplier.trim() || q.purchasedInPeriod || op.purchasedInPeriodOnly
export const needsScopedTotals = (q: StockListQuery, op: StockOperationalFilters) =>
  hasScopedFilters(q, op) || !!q.subcategory || op.missingBarcodeOnly || op.missingItemCodeOnly || op.reorderOnly || !!op.unit
/** stockFilteredStatusCountsProvider fetch status for the scoped path (one GET). */
export const scopedFetchStatus = (status: StockStatus): StockStatus =>
  status === 'low' || status === 'shortage' ? 'shortage' : status === 'critical' || status === 'out' || status === 'not_counted' ? status : 'all'
export function scopedCounts(fetchStatus: StockStatus, total: number): Partial<StatusCounts> {
  switch (fetchStatus) {
    case 'shortage': return { all: 0, low: total, critical: 0, out: 0 }
    case 'critical': return { all: 0, low: 0, critical: total, out: 0 }
    case 'out': return { all: 0, low: 0, critical: 0, out: total }
    case 'not_counted': return { all: 0, low: 0, critical: 0, out: 0, not_counted: total }
    default: return { all: total, low: 0, critical: 0, out: 0 }
  }
}

/** countWarehouseActiveFilters (top-bar badge). */
export function countActiveFilters(q: StockListQuery, op: StockOperationalFilters) {
  let c = 0
  if (q.subcategory) c++
  if (q.status !== 'all') c++
  if (op.missingBarcodeOnly) c++
  if (op.missingItemCodeOnly) c++
  if (op.reorderOnly) c++
  if (op.unit) c++
  return c
}
/** stockActiveFilterSummary (PDF header). */
export function activeFilterSummary(q: StockListQuery, op: StockOperationalFilters) {
  const parts: string[] = []
  if (q.category) parts.push(q.category)
  if (q.subcategory) parts.push(q.subcategory)
  if (q.supplier) parts.push(q.supplier)
  if (q.status === 'low') parts.push('Low')
  if (q.status === 'critical') parts.push('Critical')
  if (q.status === 'out') parts.push('Out')
  if (op.missingBarcodeOnly) parts.push('No barcode')
  if (op.missingItemCodeOnly) parts.push('No code')
  if (op.reorderOnly) parts.push('Reorder')
  if (op.purchasedInPeriodOnly) parts.push('Purchased')
  if (op.unit) parts.push(op.unit.toUpperCase())
  if (q.sort === 'recent') parts.push('Recent')
  return parts.join(' · ')
}

/* ---------------- client filter + sort ---------------- */

/** mergeStockListPage: append next page, dedupe by id. */
export function mergeStockPage(prev: Obj[], next: Obj[]): Obj[] {
  const seen = new Set(prev.map((r) => String(r.id)))
  return [...prev, ...next.filter((r) => !seen.has(String(r.id)))]
}
export const stockListMaxPage = (total: number, perPage: number) => Math.max(1, Math.ceil(total / perPage))

/** filterStockListClient. */
export function filterStockListClient(items: Obj[], op: StockOperationalFilters): Obj[] {
  return items.filter((it) => {
    if (op.missingBarcodeOnly && it.missing_barcode !== true) return false
    if (op.missingItemCodeOnly && it.missing_item_code !== true) return false
    if (op.reorderOnly) { const ro = n(it.reorder_level); if (ro <= 0 || inHandQty(it) > ro) return false }
    if (op.unit && String(it.unit ?? '').toLowerCase() !== op.unit.toLowerCase()) return false
    if (op.purchasedInPeriodOnly && n(it.period_purchased_qty) <= 0) return false
    return true
  })
}
/** stockRowSortKey. */
export function stockRowSortKey(it: Obj): number {
  if (String(it.last_stock_updated_at ?? '')) return 0
  const st = String(it.stock_status ?? '')
  if (st === 'out') return 1
  if (st === 'critical') return 2
  if (st === 'low') return 3
  if (it.missing_barcode === true || it.missing_item_code === true) return 4
  return 5
}
const lname = (it: Obj) => String(it.name ?? '').toLowerCase()
const cmp = (a: number | string, b: number | string) => (a < b ? -1 : a > b ? 1 : 0)
function prefixRank(it: Obj, q: string) {
  if (!q) return 0
  const name = lname(it); const code = String(it.item_code ?? '').toLowerCase()
  if (name.startsWith(q) || code.startsWith(q)) return 0
  if (name.includes(q) || code.includes(q)) return 1
  return 2
}
function compareByApiSort(a: Obj, b: Obj, sort: string) {
  switch (sort) {
    case 'stock_asc': return cmp(inHandQty(a), inHandQty(b))
    case 'stock_desc': return cmp(inHandQty(b), inHandQty(a))
    case 'recent': {
      const da = typeof a.days_since_last_purchase === 'number' ? a.days_since_last_purchase : 99999
      const db = typeof b.days_since_last_purchase === 'number' ? b.days_since_last_purchase : 99999
      return cmp(da, db)
    }
    default: return cmp(lname(a), lname(b))
  }
}
/** sortStockListOperational. */
export function sortStockListOperational(items: Obj[], searchQuery: string, sort: string): Obj[] {
  const q = searchQuery.trim().toLowerCase()
  const apiSort = sort.trim().toLowerCase()
  const warehouseKey = apiSort === 'name' || apiSort === ''
  return [...items].sort((a, b) => {
    if (q) { const pr = cmp(prefixRank(a, q), prefixRank(b, q)); if (pr) return pr }
    if (!warehouseKey) { const sr = compareByApiSort(a, b, apiSort); if (sr) return sr }
    else { const k = cmp(stockRowSortKey(a), stockRowSortKey(b)); if (k) return k }
    return cmp(lname(a), lname(b))
  })
}
/** stock_page._prepareItems (row patches are applied by the caller's cache). */
export function prepareStockItems(raw: Obj[], q: StockListQuery, op: StockOperationalFilters, delivery: DeliveryFilter, search: string, now = new Date()): Obj[] {
  let rows = filterStockListClient(raw, op)
  if (q.supplier) rows = rows.filter((r) => String(r.supplier_name ?? '').trim() === q.supplier)
  rows = rows.filter((r) => matchesDeliveryFilter(r, delivery, now))
  return sortStockListOperational(rows, search, q.sort)
}

/* ---------------- unit formatting (unit_utils.dart) ---------------- */

const KG = new Set(['kg', 'kilogram', 'kilograms'])
const DISCRETE = new Set(['bag', 'bags', 'sack', 'box', 'boxes', 'tin', 'tins', 'piece', 'pieces', 'pkt', 'packet'])
/** formatStockQtyNumber. */
export function formatStockQtyNumber(v: number): string {
  const r = Math.round(v)
  if (Math.abs(v - r) < 0.001) return r.toLocaleString('en-IN')
  const s = v.toFixed(2)
  return s.endsWith('0') ? s.slice(0, -1) : s
}
/** formatStockQtyForUnit. */
export function formatStockQtyForUnit(unit: string | null | undefined, v: number): string {
  if (!Number.isFinite(v)) return '—'
  const u = (unit ?? '').trim().toLowerCase()
  if (KG.has(u)) return formatStockQtyNumber(v)
  if (u && DISCRETE.has(u)) return Math.round(v).toLocaleString('en-IN')
  return formatStockQtyNumber(v)
}

/* ---------------- StockRowMetrics ---------------- */

const DELIVERED_TRUCK_MAX_DAYS = 5
const daysSince = (iso: unknown, now: Date) => {
  const s = String(iso ?? ''); if (!s) return null
  const t = Date.parse(s); if (Number.isNaN(t)) return null
  return Math.floor((now.getTime() - t) / 86_400_000)
}
export const rowUnit = (it: Obj) => String(it.stock_unit ?? it.unit ?? 'piece').toUpperCase()
/** What is on the shelf. Falls back to System for rows from endpoints that do not carry it. */
export const inHandQty = (it: Obj) => nn(it.in_hand) ?? n(it.current_stock)
export const physicalQty = (it: Obj) => nn(it.physical_stock_qty)
export const pendingDeliveryQty = (it: Obj) => nn(it.pending_delivery_qty)
export const purchasedQty = (it: Obj) => nn(it.period_purchased_qty)
export const openingQty = (it: Obj) => nn(it.opening_stock_qty)
export const isNeverCounted = (it: Obj) => physicalQty(it) == null
export const inHandLabel = (it: Obj) => formatStockQtyForUnit(rowUnit(it), inHandQty(it))
export const systemCellLabel = (it: Obj) => formatStockQtyForUnit(rowUnit(it), n(it.current_stock))
export function physicalCellLabel(it: Obj) { const p = physicalQty(it); return p == null ? '—' : formatStockQtyForUnit(rowUnit(it), p) }
export type Tone = 'muted' | 'success' | 'error' | 'warning' | 'info' | 'teal' | 'primary'
export const TONE_TEXT: Record<Tone, string> = {
  muted: 'text-muted', success: 'text-success', error: 'text-error', warning: 'text-[#ea580c]', info: 'text-info', teal: 'text-[#0f766e]', primary: 'text-primary',
}
/** In the catalog but never bought, stocked or counted: empty, not "out". The server's Out count skips these too. */
export const neverStocked = (it: Obj) => String(it.stock_status ?? '').toLowerCase() === 'out' && !it.last_purchase_at && !(Number(it.opening_stock_qty) > 0) && !it.physical_stock_counted_at && !it.last_stock_updated_at && !it.last_movement_at
export const statusLabel = (it: Obj) => neverStocked(it) ? 'No stock yet' : ({ out: 'Out of stock', low: 'Low', critical: 'Very low' })[String(it.stock_status ?? '').toLowerCase()] ?? 'In stock'
/** stockDisplayStatusFromApi → stockNumberColor. */
export function statusTone(it: Obj): Tone {
  if (neverStocked(it)) return 'muted'
  const st = String(it.stock_status ?? 'healthy').toLowerCase()
  if (st === 'out' || st === 'critical') return 'error'
  if (st === 'low') return 'warning'
  if (st === 'healthy') return 'success'
  return 'primary'
}
export function deliveryIndicator(it: Obj, now = new Date()): DeliveryIndicator {
  const pending = pendingDeliveryQty(it) ?? 0
  const po = String(it.last_purchase_human_id ?? '').trim()
  if (it.has_pending_order === true || pending > 0.001) return 'pending'
  if (po && it.last_purchase_delivered === true) {
    const age = daysSince(it.last_purchase_at, now)
    if (age == null || age <= DELIVERED_TRUCK_MAX_DAYS) return 'delivered'
  }
  if (po && it.last_purchase_delivered === false) return 'pending'
  return 'none'
}
export function matchesDeliveryFilter(it: Obj, f: DeliveryFilter, now = new Date()) {
  if (f === 'all') return true
  return deliveryIndicator(it, now) === f
}
export function shortRelative(iso: unknown, now: Date): string | null {
  let s = String(iso ?? ''); if (!s) return null
  if (/T[\d:.]+$/.test(s)) s += 'Z' // server times are UTC; without a zone the browser would read them as local
  const t = Date.parse(s); if (Number.isNaN(t)) return null
  const mins = Math.floor((now.getTime() - t) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`
  if (mins < 10080) return `${Math.floor(mins / 1440)}d ago`
  const d = new Date(t)
  return `${d.getDate()}/${d.getMonth() + 1}`
}
/** System minus Physical. Null until someone has checked the shelf. */
export const stockDiff = (it: Obj): number | null => (isNeverCounted(it) ? null : n(it.current_stock) - inHandQty(it))
/** One line under the item name: when the shelf was last checked. */
export function countedLine(it: Obj, now = new Date()): string {
  if (it.physical_stock_counted_at == null && physicalQty(it) == null) return 'Not checked yet'
  const by = String(it.physical_stock_counted_by ?? '').trim()
  return ['Checked', shortRelative(it.physical_stock_counted_at, now), by && `by ${by}`].filter(Boolean).join(' ')
}
/* ---------------- CSV (_exportStockExcel) ---------------- */

const dartDouble = (v: unknown) => { const x = n(v); return Number.isInteger(x) ? `${x}.0` : String(x) }
export function stockCsv(rows: Obj[]): string {
  const esc = (s: string) => `"${s.replaceAll('"', '""')}"`
  const lines = ['Item,Category,Subcategory,Unit,System stock,Physical stock,Opening Stock,Purchased,Reorder Level,Last Updated']
  for (const r of rows) {
    lines.push([
      esc(String(r.name ?? '')), esc(String(r.category_name ?? '')), esc(String(r.subcategory_name ?? '')),
      esc(String(r.stock_unit ?? r.unit ?? '')),
      dartDouble(r.current_stock), dartDouble(inHandQty(r)), dartDouble(r.opening_stock_qty), dartDouble(r.period_purchased_qty), dartDouble(r.reorder_level),
      esc(String(r.last_stock_updated_at ?? '')),
    ].join(','))
  }
  return lines.join('\n') + '\n'
}

/** Hint only (the server owns stock): how much to order so stock + pending reaches the reorder level. 0 = no hint. */
export function suggestOrderQty(it: Obj): number {
  const reorder = nn(it.reorder_level) ?? 0
  const need = reorder - inHandQty(it) - (pendingDeliveryQty(it) ?? 0)
  return need > 0 ? Math.ceil(need) : 0
}
export interface PlanCell { kind: 'pending' | 'order' | 'none'; primary: string; sub?: string; qty: number }
/** Purchase-plan column: a truck is already coming, or the item is low/out and should be ordered, or nothing to do. */
export function planCell(it: Obj): PlanCell {
  const pending = pendingDeliveryQty(it) ?? nn(it.total_pending_delivery_qty) ?? 0
  const unit = rowUnit(it)
  if (pending > 0.001) return { kind: 'pending', primary: `+${formatStockQtyForUnit(unit, pending)}`, sub: 'on the way', qty: 0 }
  if (neverStocked(it)) return { kind: 'none', primary: '—', qty: 0 }
  const st = String(it.stock_status ?? '').toLowerCase()
  const low = st === 'low' || st === 'critical' || st === 'out' || inHandQty(it) <= 0
  if (!low) return { kind: 'none', primary: '—', qty: 0 }
  const q = suggestOrderQty(it)
  return { kind: 'order', primary: q > 0 ? `${formatStockQtyForUnit(unit, q)}` : 'Order', sub: q > 0 ? 'to order' : undefined, qty: q }
}
