/**
 * Ports for item_detail_page.dart + widgets: item_detail_tab_matrix, item_stock_snapshot (status), item_stock_snapshot_card,
 * item_physical_verification_card, item_analytics_section, item_ledger_section, item_purchase_history_section,
 * item_supplier_intelligence_section, item_timeline_section, stock_item_history_panel, core/catalog/item_trade_history.dart.
 */
import { api, ApiError, bizPath } from '@/api/client'
import { listTradePurchases } from '@/features/purchase/api'
import { lineInclusive, purchaseRateSuffix, displayPurchaseRate } from '@/features/purchase/domain/detailDisplay'
import { parseDeliveryStatus, parsePurchaseStatus, parseTradePurchase, type DeliveryStatus, type TradePurchase, type TradePurchaseLine } from '@/features/purchase/domain/tradePurchase'
import { buildStockChangesFeedRaw, isPhysicalFloorRow, parseAuditTimestamp } from '@/features/stock/stockChanges'
import { formatStockQtyForUnit, formatStockQtyNumber, type Obj } from '@/features/stock/stockList'

const num = (v: unknown) => { const x = typeof v === 'number' ? v : Number(v); return Number.isFinite(x) ? x : 0 }
const str = (v: unknown) => (v == null ? '' : String(v)).trim()

/* ---------- tab matrix (item_detail_tab_matrix.dart) ---------- */
export type ItemTabId = 'overview' | 'purchases' | 'activity'
export const itemDetailTabsForRole = (isStaff: boolean): { id: ItemTabId; label: string }[] =>
  isStaff ? [{ id: 'overview', label: 'Overview' }, { id: 'activity', label: 'Activity' }]
    : [{ id: 'overview', label: 'Overview' }, { id: 'purchases', label: 'Purchases' }, { id: 'activity', label: 'Activity' }]
export function itemDetailInitialTabIndex(tabQuery: string | null | undefined, isStaff: boolean): number {
  const tab = tabQuery?.trim().toLowerCase()
  let target: ItemTabId
  if (isStaff) target = ['history', 'stock-history', 'activity', 'ledger'].includes(tab ?? '') ? 'activity' : 'overview'
  else if (['purchases', 'purchase', 'ledger', 'analytics', 'price'].includes(tab ?? '')) target = tab === 'analytics' || tab === 'price' ? 'overview' : 'purchases'
  else if (['history', 'stock-history', 'activity'].includes(tab ?? '')) target = 'activity'
  else target = 'overview'
  const idx = itemDetailTabsForRole(isStaff).findIndex((t) => t.id === target)
  return idx < 0 ? 0 : idx
}

/* ---------- API ---------- */
export interface ItemBundle { catalog: Obj; stock: Obj; activity: Obj }
const bundleUnavailable = (e: unknown) => e instanceof ApiError && [404, 405, 501].includes(e.status)
/** itemDetailBundleProvider: one bundle call, falling back to the separate calls when the endpoint is missing. */
export async function fetchItemBundle(bid: string, id: string, signal?: AbortSignal): Promise<ItemBundle> {
  try {
    const raw = await api<Obj>(bizPath(bid, `/stock/${id}/bundle`), { signal })
    const o = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
    return { stock: o(raw.detail), catalog: o(raw.catalog_snapshot), activity: o(raw.activity) }
  } catch (e) {
    if (!bundleUnavailable(e)) throw e
    const [stock, catalog, activity] = await Promise.all([
      api<Obj>(bizPath(bid, `/stock/${id}`), { signal }).catch(() => ({})),
      api<Obj>(bizPath(bid, `/catalog-items/${id}`), { signal }).catch(() => ({})),
      api<Obj>(bizPath(bid, `/stock/${id}/activity`), { query: { limit: 50 }, signal }).catch(() => ({})),
    ])
    return { stock, catalog, activity }
  }
}
/** itemStockIntelligenceProvider: last 30 days. */
export function fetchItemIntelligence(bid: string, id: string, now = new Date()) {
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const start = new Date(now); start.setDate(start.getDate() - 29)
  return api<Obj>(bizPath(bid, `/stock/${id}/intelligence`), { query: { period_start: iso(start), period_end: iso(now) } })
}
export const fetchItemAudit = (bid: string, id: string) => api<Obj[]>(bizPath(bid, `/stock/audit/${id}`))
export const fetchItemPhysicalCounts = (bid: string, id: string) => api<Obj[]>(bizPath(bid, `/stock/physical-counts/by-item/${id}`), { query: { limit: 50 } })
export const fetchItemActivity = (bid: string, id: string) => api<Obj>(bizPath(bid, `/stock/${id}/activity`), { query: { limit: 50 } })
export async function fetchItemPurchases(bid: string, id: string): Promise<TradePurchase[]> {
  const raw = await listTradePurchases(bid, { limit: 50, catalogItemId: id, includeLines: true })
  const out: TradePurchase[] = []
  for (const r of raw) { try { out.push(parseTradePurchase(r)) } catch { /* skip malformed */ } }
  return out
}
export const patchReorderLevel = (bid: string, id: string, level: number) =>
  api<Obj>(bizPath(bid, `/catalog-items/${id}`), { method: 'PATCH', body: { reorder_level: level } })

/* ---------- ItemStockSnapshot (domain/item_stock_snapshot.dart) ---------- */
export type SnapshotStatus = 'healthy' | 'lowStock' | 'outOfStock' | 'negative' | 'mismatch' | 'pendingVerification'
export interface ItemSnapshot {
  unitLabel: string; openingQty: number; purchasedQty: number; physicalQty: number; systemQty: number; diffQty: number; reorderLevel: number
  hasPendingIncoming: boolean; pendingIncomingDays: number | null; lastUpdatedAt: Date | null; lastUpdatedBy: string | null; needsVerification: boolean
}
export function snapshotStatus(s: ItemSnapshot): SnapshotStatus {
  if (s.systemQty < -0.0001) return 'negative'
  if (s.needsVerification || !Number.isFinite(s.diffQty)) return 'pendingVerification'
  if (Math.abs(s.diffQty) > 0.0001) return 'mismatch'
  if (s.systemQty <= 0.0001) return 'outOfStock'
  if (s.reorderLevel > 0.0001 && s.systemQty <= s.reorderLevel) return 'lowStock'
  return 'healthy'
}
export const STATUS_CHIP: Record<SnapshotStatus, string> = {
  healthy: 'HEALTHY', lowStock: 'LOW STOCK', outOfStock: 'OUT OF STOCK', negative: 'NEGATIVE STOCK', mismatch: 'MISMATCH', pendingVerification: 'PENDING VERIFICATION',
}
export const STATUS_TONE: Record<SnapshotStatus, 'success' | 'warning' | 'error' | 'info'> = {
  healthy: 'success', lowStock: 'warning', outOfStock: 'error', negative: 'error', mismatch: 'error', pendingVerification: 'info',
}
const fmtDiff = (n: number) => {
  const s = n.toFixed(Math.abs(n) < 1 ? 2 : 0)
  return s.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1')
}
export function diffLabel(s: ItemSnapshot): string {
  if (!Number.isFinite(s.diffQty)) {
    if (s.needsVerification) return 'Verify needed'
    if (s.openingQty <= 0.0001 && s.systemQty <= 0.0001) return 'Opening not set'
    return 'Count pending'
  }
  const abs = Math.abs(s.diffQty)
  if (abs <= 0.0001) return s.needsVerification ? 'Verify needed' : 'No difference'
  const n = fmtDiff(abs)
  return s.diffQty < 0 ? `${n} ${s.unitLabel} missing` : `${n} ${s.unitLabel} extra`
}
/** ItemStockSnapshotCard._buildWithStock derivation (card variant, not the list-row factory). */
export function snapshotFromStock(stock: Obj): ItemSnapshot {
  const unit = str(stock.stock_unit ?? stock.unit ?? 'piece') || 'piece'
  const physicalQty = num(stock.physical_stock_qty)
  const systemQty = num(stock.current_stock)
  const hasPhysicalCount = physicalQty > 0.001 || stock.physical_stock_counted_at != null
  const diffField = stock.physical_stock_difference_qty
  const lifetimeDelivered = num(stock.total_delivered_qty)
  const upd = stock.last_stock_updated_at ? new Date(String(stock.last_stock_updated_at)) : null
  const by = str(stock.last_stock_updated_by)
  return {
    unitLabel: unit.toUpperCase(), openingQty: num(stock.opening_stock_qty), purchasedQty: lifetimeDelivered > 0 ? lifetimeDelivered : num(stock.period_purchased_qty),
    physicalQty, systemQty, diffQty: diffField != null ? num(diffField) : hasPhysicalCount ? physicalQty - systemQty : 0, reorderLevel: num(stock.reorder_level),
    hasPendingIncoming: stock.has_pending_order === true, pendingIncomingDays: typeof stock.pending_order_days === 'number' ? stock.pending_order_days : null,
    lastUpdatedAt: upd && !Number.isNaN(upd.getTime()) ? upd : null, lastUpdatedBy: by || null, needsVerification: stock.needs_verification === true,
  }
}
export function timeAgo(d: Date, now = new Date()): string {
  const mins = Math.floor((now.getTime() - d.getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const h = Math.floor(mins / 60)
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`
}
export const qtyText = (n: number, unit: string) => (!Number.isFinite(n) ? '—' : Math.abs(n) < 0.001 ? '0' : formatStockQtyForUnit(unit, n))
export function trackingParts(stock: Obj, openingQty: number): string[] {
  const out: string[] = []
  if (str(stock.item_code)) out.push(`Code ${str(stock.item_code)}`)
  if (str(stock.barcode)) out.push(`Barcode ${str(stock.barcode)}`)
  if (str(stock.rack_location)) out.push(`Rack ${str(stock.rack_location)}`)
  const mode = stock.stock_tracking && typeof stock.stock_tracking === 'object' ? str((stock.stock_tracking as Obj).mode) : ''
  if (mode) out.push(mode.replace(/_/g, ' '))
  if (stock.is_perishable === true) out.push('Perishable')
  if (openingQty > 0.001) out.push(`Opening ${formatStockQtyNumber(openingQty)}`)
  return out
}

/* ---------- verification log ---------- */
export function stockAdjustmentTypeLabel(raw: unknown): string {
  const t = str(raw).toLowerCase()
  switch (t) {
    case 'purchase': case 'delivery_receive': return 'DELIVERED'
    case 'quick_purchase': return 'PURCHASED'
    case 'verification': case 'physical_count': return 'VERIFICATION'
    case 'correction': return 'CORRECTION'
    case 'damaged': case 'damage': return 'DAMAGE'
    case 'opening_stock': case 'opening_stock_setup': return 'OPENING'
    case 'sale': return 'SALE'
    case 'undo': return 'UNDO'
    default: return t === '' ? 'ADJUSTMENT' : t.toUpperCase().replace(/_/g, ' ')
  }
}
export const fmtQ = (n: number) => (!Number.isFinite(n) ? '—' : Math.abs(n) < 0.001 ? '0' : fmtDiff(n))

/* ---------- analytics (item_analytics_section) ---------- */
export interface AnalyticsView { empty: boolean; current: number; purchased: number; usage: number; daily: number; needsVerify: boolean; openingUnset: boolean; unitLabel: string; hint: string }
export function analyticsView(stock: Obj, intel: Obj): AnalyticsView {
  const unit = str(stock.stock_unit ?? stock.unit).toUpperCase()
  const current = num(stock.current_stock)
  const purchased = num(intel.period_purchased_qty ?? stock.period_purchased_qty)
  const usage = num(intel.period_usage_qty)
  const needsVerify = intel.needs_verification === true || stock.needs_verification === true
  const openingUnset = stock.opening_stock_set_at == null && current === 0 && purchased === 0
  const daily = usage > 0 ? usage / 30 : 0
  const days = daily > 0.0001 ? current / daily : null
  let hint: string
  if (openingUnset) hint = 'Opening stock not set yet — reorder hints need movement history.'
  else if (days == null) hint = 'Not enough movement data to predict reorder.'
  else {
    const d = Math.min(Math.max(days, 0), 9999)
    const n = d.toFixed(0)
    hint = d <= 3 ? `Reorder immediately (≈${n} days remaining).` : d <= 7 ? `Reorder soon (≈${n} days remaining).` : d <= 15 ? `Plan reorder (≈${n} days remaining).` : `Stock looks healthy (≈${n} days remaining).`
  }
  return { empty: purchased === 0 && usage === 0 && !openingUnset, current, purchased, usage, daily, needsVerify, openingUnset, unitLabel: unit || 'UNIT', hint }
}

/* ---------- ledger section ---------- */
export type LedgerRange = '7d' | '30d' | '90d' | 'All'
export type LedgerKind = 'All' | 'Purchase' | 'Physical' | 'Correction' | 'Damage' | 'Sale' | 'Transfer'
export const LEDGER_RANGES: LedgerRange[] = ['7d', '30d', '90d', 'All']
export const LEDGER_KINDS: LedgerKind[] = ['All', 'Purchase', 'Physical', 'Correction', 'Damage', 'Sale', 'Transfer']
function kindAllows(k: LedgerKind, kind: string): boolean {
  switch (k) {
    case 'All': return true
    case 'Purchase': return kind.includes('purchase')
    case 'Physical': return kind.includes('physical')
    case 'Correction': return kind.includes('correction') || kind.includes('manual')
    case 'Damage': return kind.includes('damage') || kind.includes('damaged') || kind.includes('expired')
    case 'Sale': return kind.includes('sale') || kind.includes('usage')
    case 'Transfer': return kind.includes('transfer')
  }
}
export function applyLedgerFilters(rows: Obj[], range: LedgerRange, kind: LedgerKind, now = new Date()): Obj[] {
  const days = { '7d': 7, '30d': 30, '90d': 90, All: 0 }[range]
  const since = days ? new Date(now.getTime() - days * 86400000) : null
  return rows.filter((r) => {
    const created = r.created_at ? new Date(String(r.created_at)) : null
    if (since && created && !Number.isNaN(created.getTime()) && created < since) return false
    return kindAllows(kind, str(r.kind ?? r.movement_kind).toLowerCase())
  })
}
export interface LedgerRowView { title: string; delta: string; meta: string; danger: boolean; supplierLine: string; notes: string; purchaseId: string | null }
const ROLE_LABEL = (role: string) => (['owner', 'admin', 'super_admin'].includes(role) ? 'Owner' : role === 'manager' ? 'Manager' : role === 'staff' ? 'Staff' : role ? role[0]!.toUpperCase() + role.slice(1) : '')
const ledgerDate = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
export function ledgerRowView(e: Obj, unitLabel: string): LedgerRowView {
  const kind = str(e.kind)
  const delta = num(e.delta_qty)
  const at = e.created_at ? new Date(String(e.created_at)) : null
  const lbl = (v: unknown) => (v == null ? '—' : formatStockQtyNumber(num(v)))
  const actor = str(e.actor_name)
  const role = ROLE_LABEL(str(e.actor_role).toLowerCase())
  const supplier = str(e.supplier_name), broker = str(e.broker_name)
  const when = at && !Number.isNaN(at.getTime()) ? ledgerDate.format(at).replace(',', '').replace(' at ', ' • ').replace(/(\d{4}) (\d)/, '$1 • $2') : ''
  return {
    title: str(e.title) || kind,
    delta: delta === 0 ? '—' : `${delta > 0 ? '+' : ''}${formatStockQtyNumber(delta)} ${unitLabel}`,
    meta: [when, actor, role, `${lbl(e.qty_before)} → ${lbl(e.qty_after)}`].filter((x, i) => (i === 0 || i === 1 || i === 2 ? x : true) && x !== '').join('  ·  '),
    danger: kind.includes('damage') || kind.includes('correction') || kind.includes('physical'),
    supplierLine: [supplier && `Supplier: ${supplier}`, broker && `Broker: ${broker}`].filter(Boolean).join('  •  '),
    notes: str(e.notes),
    purchaseId: str(e.source_type) === 'trade_purchase' && str(e.source_id) ? str(e.source_id) : null,
  }
}

/* ---------- purchase rows (core/catalog/item_trade_history.dart) ---------- */
export interface ItemTradeRow {
  purchaseId: string; humanId: string; purchaseDate: Date; supplierName: string; brokerName: string | null
  line: TradePurchaseLine; deliveryStatus: DeliveryStatus; committed: boolean; lineTotal: number; rate: number; rateDim: string
}
export const purchaseCountsForCatalogIntel = (p: TradePurchase) => !['draft', 'cancelled', 'deleted'].includes(parsePurchaseStatus(p.derivedStatus))
export function itemTradeHistoryRows(purchases: TradePurchase[], catalogItemId: string, catalogItemName?: string): ItemTradeRow[] {
  if (!catalogItemId) return []
  const out: ItemTradeRow[] = []
  const want = catalogItemName?.trim().toLowerCase()
  for (const p of purchases) {
    if (!purchaseCountsForCatalogIntel(p)) continue
    for (const ln of p.lines) {
      const lid = (ln.catalogItemId ?? '').trim()
      const belongs = lid === catalogItemId || (!!want && lid === '' && ln.itemName.trim().toLowerCase() === want)
      if (!belongs) continue
      const ds = parseDeliveryStatus(p.deliveryStatus)
      out.push({ purchaseId: p.id, humanId: p.humanId ?? '', purchaseDate: p.purchaseDate, supplierName: p.supplierName ?? '—', brokerName: p.brokerName, line: ln, deliveryStatus: ds, committed: ds === 'stock_committed', lineTotal: lineInclusive(ln), rate: displayPurchaseRate(ln), rateDim: purchaseRateSuffix(ln) })
    }
  }
  return out.sort((a, b) => b.purchaseDate.getTime() - a.purchaseDate.getTime())
}
export type PurchaseRange = '7d' | '30d' | '90d' | '365d' | 'All'
export const PURCHASE_RANGES: PurchaseRange[] = ['7d', '30d', '90d', '365d', 'All']
export function applyPurchaseRange(rows: ItemTradeRow[], range: PurchaseRange, now = new Date()): ItemTradeRow[] {
  const days = { '7d': 7, '30d': 30, '90d': 90, '365d': 365, All: 0 }[range]
  if (!days) return rows
  const since = now.getTime() - days * 86400000
  return rows.filter((r) => r.purchaseDate.getTime() > since)
}
const bagFamily = (u: string) => { const x = u.trim().toLowerCase(); return x.includes('bag') || x.includes('sack') }
export function itemTradeHistoryTotalsLine(rows: ItemTradeRow[]): string {
  let bags = 0, boxes = 0, tins = 0, kg = 0
  for (const r of rows) {
    const u = r.line.unit, q = r.line.qty, up = u.toUpperCase()
    if (bagFamily(u)) bags += q
    else if (up.includes('BOX')) boxes += q
    else if (up.includes('TIN')) tins += q
    else if (up.includes('KG')) kg += q
  }
  const parts: string[] = []
  if (bags > 0.001) parts.push(`Bags ${formatStockQtyForUnit('bag', bags)}`)
  if (boxes > 0.001) parts.push(`Box ${formatStockQtyForUnit('box', boxes)}`)
  if (tins > 0.001) parts.push(`Tin ${formatStockQtyForUnit('tin', tins)}`)
  if (kg > 0.001) parts.push(`KG ${formatStockQtyForUnit('kg', kg)}`)
  return parts.join(' · ')
}
export const itemTradeHistoryCommittedTotalsLine = (rows: ItemTradeRow[]) => { const c = rows.filter((r) => r.committed); return c.length ? itemTradeHistoryTotalsLine(c) : '' }

/* ---------- supplier intelligence ---------- */
export interface SupplierAgg { name: string; lastPurchaseAt: Date | null; purchaseCount: number; totalQty: number; totalAmount: number; avgRate: number | null; latestRate: number | null }
export function aggregateSuppliers(rows: ItemTradeRow[]): SupplierAgg[] {
  const by = new Map<string, SupplierAgg>()
  for (const r of rows) {
    const key = r.supplierName.trim() || '—'
    const a = by.get(key) ?? { name: key, lastPurchaseAt: null, purchaseCount: 0, totalQty: 0, totalAmount: 0, avgRate: null, latestRate: null }
    by.set(key, a)
    a.purchaseCount += 1
    if (!a.lastPurchaseAt || r.purchaseDate > a.lastPurchaseAt) a.lastPurchaseAt = r.purchaseDate
    a.totalQty += r.line.qty
    a.totalAmount += r.lineTotal
    if (r.line.qty > 0.0001) a.latestRate = r.lineTotal / r.line.qty
    if (a.totalQty > 0.0001 && a.totalAmount > 0.01) a.avgRate = a.totalAmount / a.totalQty
  }
  return [...by.values()].sort((a, b) => b.totalQty - a.totalQty)
}

/* ---------- timeline section ---------- */
export type TimelineKind = 'All' | 'Purchases' | 'Adjustments' | 'Transfers' | 'Sales' | 'Physical'
export const TIMELINE_KINDS: TimelineKind[] = ['All', 'Purchases', 'Adjustments', 'Transfers', 'Sales', 'Physical']
export function timelineMatches(row: Obj, kindFilter: TimelineKind, q: string): boolean {
  const kind = str(row.kind ?? row.type ?? row.activity_kind).toLowerCase()
  const title = str(row.title).toLowerCase()
  const kindOk = (() => {
    switch (kindFilter) {
      case 'All': return true
      case 'Purchases': return kind.includes('purchase') || kind.includes('delivery') || title.includes('purchase')
      case 'Adjustments': return kind.includes('correction') || kind.includes('adjust') || kind.includes('damage') || kind.includes('wastage') || title.includes('adjust') || title.includes('correction')
      case 'Transfers': return kind.includes('transfer') || title.includes('transfer')
      case 'Sales': return kind.includes('sale') || title.includes('sale')
      case 'Physical': return kind.includes('physical') || kind.includes('count') || title.includes('physical')
    }
  })()
  if (!kindOk) return false
  if (!q) return true
  return [row.title, row.actor_name, row.kind, row.notes, row.reason].map((e) => (e == null ? '' : String(e).toLowerCase())).join(' ').includes(q)
}
export const timelineFallbackTitle = (row: Obj) => { const k = str(row.kind); return k ? k.replace(/_/g, ' ') : 'Stock movement' }

/* ---------- stock item history panel ---------- */
export type HistoryFilter = 'All time' | 'Today' | 'This week' | 'This month' | 'Physical'
export const HISTORY_FILTERS: HistoryFilter[] = ['All time', 'Today', 'This week', 'This month', 'Physical']
export function historyRows(audit: Obj[], physical: Obj[], filter: HistoryFilter, now = new Date()): { all: Obj[]; filtered: Obj[] } {
  let rows = buildStockChangesFeedRaw(audit, physical)
  if (filter === 'Physical') rows = rows.filter(isPhysicalFloorRow)
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const filtered = rows.filter((r) => {
    const at = parseAuditTimestamp(r)
    if (filter === 'All time' || filter === 'Physical' || !at) return true
    const d = new Date(at.getFullYear(), at.getMonth(), at.getDate())
    if (filter === 'Today') return d.getTime() === day.getTime()
    if (filter === 'This week') return d >= new Date(day.getTime() - 7 * 86400000)
    return at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth()
  })
  return { all: rows, filtered }
}
export interface HistoryRowView { title: string; sub: string; time: string; tone: 'teal' | 'success' | 'error' | 'muted' }
const histTime = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
const whole = (n: number) => (n === Math.round(n) ? String(Math.round(n)) : n.toFixed(2))
export function historyRowView(r: Obj): HistoryRowView {
  const physical = isPhysicalFloorRow(r)
  const oldQ = num(r.old_qty ?? r.system_qty)
  const newQ = num(r.new_qty ?? r.counted_qty)
  const diff = physical ? num(r.difference_qty ?? newQ - oldQ) : newQ - oldQ
  const at = parseAuditTimestamp(r)
  const reason = str(r.reason) || (physical ? 'Physical remaining' : str(r.adjustment_type) || 'Stock update')
  const who = str(r.updated_by_name) || str(r.counted_by_name) || '—'
  const s = diff > 0 ? '+' : ''
  return {
    title: physical ? `Floor ${whole(newQ)} (system ${oldQ.toFixed(0)}, diff ${s}${whole(diff)})` : `${s}${whole(diff)} (${oldQ.toFixed(0)} → ${newQ.toFixed(0)})`,
    sub: `${reason} · by ${who}`,
    time: at ? histTime.format(at).replace(',', ' ·') : '',
    tone: physical ? 'teal' : diff > 0 ? 'success' : diff < 0 ? 'error' : 'muted',
  }
}
