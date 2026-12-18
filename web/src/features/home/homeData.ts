/**
 * Port of core/providers/home_dashboard_provider.dart (period, range, snapshot parse),
 * delivery_pipeline_provider.dart and home formatters. Pure: unit-tested.
 */
import { api, bizPath } from '@/api/client'
import { create } from 'zustand'

type Obj = Record<string, unknown>
const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? ''))
  return Number.isFinite(n) ? n : 0
}
const int = (v: unknown) => Math.trunc(num(v))
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})

/* ---- period ---- */
export type HomePeriod = 'today' | 'week' | 'month' | 'year' | 'allTime' | 'custom'
export const HOME_PERIODS: [HomePeriod, string][] = [['today', 'Today'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['allTime', 'All time'], ['custom', 'Custom']]
export const periodLabel = (p: HomePeriod) => HOME_PERIODS.find(([k]) => k === p)![1]
export interface CustomRange { start: Date; endInclusive: Date }

const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
/** homePeriodRange: half-open [start, end) in local days. */
export function homePeriodRange(p: HomePeriod, now = new Date(), custom: CustomRange | null = null): { start: Date; end: Date } {
  const endOfDay = addDays(day(now), 1)
  if (p === 'custom' && custom) return { start: day(custom.start), end: addDays(day(custom.endInclusive), 1) }
  switch (p) {
    case 'today': return { start: day(now), end: endOfDay }
    case 'week': return { start: addDays(day(now), -6), end: endOfDay }
    case 'month': return { start: addDays(day(now), -29), end: endOfDay }
    case 'year': return { start: new Date(now.getFullYear(), 0, 1), end: endOfDay }
    case 'allTime': return { start: new Date(1970, 0, 1), end: new Date(2099, 11, 31, 23, 59, 59, 999) }
    default: return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: endOfDay }
  }
}
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** API window: inclusive from/to dates (lastInclusive = end - 1ms). */
export function homeApiRange(p: HomePeriod, custom: CustomRange | null, now = new Date()) {
  const r = homePeriodRange(p, now, custom)
  return { from: ymd(r.start), to: ymd(new Date(r.end.getTime() - 1)) }
}

/** homePeriodProvider (default month) + homeCustomDateRangeProvider. */
export const useHomePeriod = create<{ period: HomePeriod; custom: CustomRange | null; set: (p: HomePeriod, c?: CustomRange | null) => void }>((set) => ({
  period: 'month',
  custom: null,
  set: (period, custom) => set((s) => ({ period, custom: custom === undefined ? s.custom : custom })),
}))

/* ---- snapshot ---- */
export interface WarehouseAlerts { pendingDeliveries: number; lowStock: number; criticalStock: number; pendingVerifications: number; missingBarcode: number }
export interface HomeOperational {
  stockStatusCounts: Record<string, number>
  warehouseAlerts: WarehouseAlerts
  deliveryPipeline: Obj
  notificationsUnread: number
  recentTradePurchases: Obj[]
}
export interface StockInHand { totalValueInr: number; bags: number; boxes: number; tins: number; kg: number; itemCount: number }
export interface HomeDashboard {
  degraded: boolean
  totalPurchase: number
  totalProfit: number
  profitPercent: number | null
  totalKg: number; totalBags: number; totalBoxes: number; totalTins: number
  purchaseCount: number
  pendingDeliveryCount: number
  supplierCount: number
  brokerCount: number
  receivedDeliveryCount: number
  itemSliceCount: number
  operational: HomeOperational | null
  stockInHand: StockInHand | null
}

/** homeDashboardDataFromApiSnapshot + HomeOperationalBundle.fromSnapshot + HomeStockInHandSummary.fromSnapshot */
export function parseHomeOverview(snap: Obj): HomeDashboard {
  const s = obj(snap.summary), u = obj(snap.unit_totals)
  const totalPurchase = num(s.total_purchase)
  const totalLanding = s.total_landing == null ? totalPurchase : num(s.total_landing)
  const totalSelling = num(s.total_selling)
  const op = snap.home_operational && typeof snap.home_operational === 'object' ? obj(snap.home_operational) : null
  let operational: HomeOperational | null = null
  if (op) {
    const counts: Record<string, number> = {}
    for (const [k, v] of Object.entries(obj(op.stock_status_counts))) counts[k] = int(v)
    const w = obj(op.warehouse_alerts)
    operational = {
      stockStatusCounts: counts,
      warehouseAlerts: {
        pendingDeliveries: int(w.pending_deliveries), lowStock: int(w.low_stock), criticalStock: int(w.critical_stock),
        pendingVerifications: int(w.pending_verifications), missingBarcode: int(w.missing_barcode),
      },
      deliveryPipeline: obj(op.delivery_pipeline),
      notificationsUnread: int(op.notifications_unread),
      recentTradePurchases: Array.isArray(op.recent_trade_purchases) ? (op.recent_trade_purchases as Obj[]) : [],
    }
  }
  const sh = snap.stock_in_hand && typeof snap.stock_in_hand === 'object' ? obj(snap.stock_in_hand) : null
  return {
    degraded: snap.degraded === true,
    totalPurchase,
    totalProfit: s.total_profit == null ? totalSelling - totalLanding : num(s.total_profit),
    profitPercent: s.profit_percent == null ? null : num(s.profit_percent),
    totalKg: num(u.total_kg), totalBags: num(u.total_bags), totalBoxes: num(u.total_boxes), totalTins: num(u.total_tins),
    purchaseCount: int(s.deals),
    pendingDeliveryCount: int(s.pending_delivery_count),
    supplierCount: int(s.supplier_count),
    brokerCount: int(s.broker_count),
    receivedDeliveryCount: int(s.received_delivery_count),
    itemSliceCount: Array.isArray(snap.item_slices) ? snap.item_slices.length : 0,
    operational,
    stockInHand: sh ? { totalValueInr: num(sh.total_value_inr), bags: num(sh.bags), boxes: num(sh.boxes), tins: num(sh.tins), kg: num(sh.kg), itemCount: int(sh.item_count) } : null,
  }
}

/** deliveryPipelinePendingCount */
export const pipelinePending = (p: Obj | null | undefined) =>
  !p ? 0 : ['pending', 'dispatched', 'in_transit', 'arrived', 'staff_verifying', 'staff_verified', 'partial'].reduce((a, k) => a + int(p[k]), 0)
export const pipelineBuckets = (p: Obj) => ({
  dispatched: int(p.dispatched) + int(p.in_transit),
  arrived: int(p.arrived) + int(p.staff_verifying),
  readyCommit: int(p.staff_verified) + int(p.partial),
  stale: int(p.stale),
  pendingAmount: num(p.total_pending_amount),
})

/* ---- formatters (home_formatters.dart, home_pack_unit_word.dart) ---- */
const inr0 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0, minimumFractionDigits: 0 })
export const homeInr = (n: number) => inr0.format(n)
export const homeFmtQty = (q: number) => (q === Math.round(q) ? String(Math.round(q)) : q.toFixed(1))
export const packWord = (unit: string, qty: number) => { const u = unit.toUpperCase(); return qty === 1 ? u : u === 'BOX' ? 'BOXES' : `${u}S` }
/** inventoryUnitsLine */
export function unitsLine(x: { bags: number; boxes: number; tins: number; kg: number }): string {
  const parts: string[] = []
  if (x.bags > 0) parts.push(`${homeFmtQty(x.bags)} ${packWord('BAG', x.bags)}`)
  if (x.boxes > 0) parts.push(`${homeFmtQty(x.boxes)} ${packWord('BOX', x.boxes)}`)
  if (x.tins > 0) parts.push(`${homeFmtQty(x.tins)} ${packWord('TIN', x.tins)}`)
  if (x.kg > 0) parts.push(`${homeFmtQty(x.kg)} KG`)
  return parts.join(' · ')
}
/** homeRefreshAgo */
export function refreshAgo(at: number | null, now = Date.now()): string {
  if (!at) return 'just now'
  const s = (now - at) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  return `${Math.floor(s / 3600)}h ago`
}
/** _warehouseCode + _shortWarehouseName (home_compact_header.dart) */
export const warehouseCode = (bid: string | null | undefined) => {
  if (!bid) return 'WH'
  const c = bid.replaceAll('-', '')
  return c.length >= 4 ? `WH-${c.slice(0, 4).toUpperCase()}` : `WH-${c.toUpperCase()}`
}
export function shortWarehouseName(raw: string): string {
  const cleaned = raw.replace(/\b(Purchase|Purchases|Assistant|Agency)\b/gi, '').replace(/\s+/g, ' ').trim()
  if (!cleaned) return raw
  return cleaned.length <= 18 ? cleaned : `${cleaned.slice(0, 18).trim()}…`
}

/** Activity rows from purchases in the period (home_owner_dashboard_providers.dart _fetchHomeWarehouseActivity, purchase part). */
/* ---- API ---- */
export const homeOverview = (bid: string, from: string, to: string, signal?: AbortSignal) =>
  api<Obj>(bizPath(bid, '/reports/home-overview'), {
    signal,
    query: { from, to, compact: true, shell_bundle: true, tz_offset_minutes: String(-new Date().getTimezoneOffset()) },
  })
export const openingStockMissing = (bid: string) => api<Obj>(bizPath(bid, '/stock/opening/missing'))
export const unreadReorderRequests = (bid: string) =>
  api<Obj[]>(bizPath(bid, '/notifications'), { query: { kind: 'reorder_request', unread_only: true, per_page: 100 } })
