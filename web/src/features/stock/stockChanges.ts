/**
 * Stock "Activity" tab feed — ports of stockChangesFeedProvider / mergeStockActivityRows / normalizePhysicalFeedRows
 * (stock_list_providers.dart) and core/utils/stock_audit_rows.dart.
 */
import { api, bizPath } from '@/api/client'
import { homePeriodRange, type HomePeriod } from '@/features/home/homeData'
import type { Obj } from './stockList'

export type FeedFilter = 'all' | 'todayPhysical'

export const stockAuditRecent = (bid: string) => api<Obj[]>(bizPath(bid, '/stock/audit/recent'), { query: { limit: 250 } })
export const physicalCountsRecent = (bid: string) => api<Obj[]>(bizPath(bid, '/stock/physical-counts/recent'), { query: { limit: 250 } })

const num = (v: unknown) => { const x = typeof v === 'number' ? v : Number(v); return Number.isFinite(x) ? x : 0 }

export function parseAuditTimestamp(r: Obj): Date | null {
  for (const k of ['updated_at', 'counted_at', 'created_at', 'audited_at', 'at', 'on']) {
    const raw = r[k]
    if (raw == null) continue
    const t = Date.parse(String(raw))
    if (!Number.isNaN(t)) return new Date(t)
  }
  return null
}
export function auditQtyDelta(r: Obj): number {
  const legacy = r.qty_delta ?? r.delta
  if (legacy != null) return num(legacy)
  return num(r.new_qty) - num(r.old_qty)
}
export const isPhysicalFloorRow = (r: Obj) => r.feed_kind === 'physical_floor' || r.adjustment_type === 'physical_floor'

export function normalizePhysicalRows(rows: Obj[]): Obj[] {
  return rows.map((r) => ({
    ...r,
    feed_kind: r.feed_kind ?? 'physical_floor',
    adjustment_type: r.adjustment_type ?? 'physical_floor',
    ...(r.updated_at == null && r.counted_at != null ? { updated_at: r.counted_at } : {}),
    ...(r.updated_by_name == null && r.counted_by_name != null ? { updated_by_name: r.counted_by_name } : {}),
    ...(r.old_qty == null && r.system_qty != null ? { old_qty: r.system_qty } : {}),
    ...(r.new_qty == null && r.counted_qty != null ? { new_qty: r.counted_qty } : {}),
  }))
}
const newestFirst = (rows: Obj[]) =>
  [...rows].sort((a, b) => (parseAuditTimestamp(b)?.getTime() ?? 0) - (parseAuditTimestamp(a)?.getTime() ?? 0))

/** mergeStockActivityRows + applyFilters (period window [start,end), optional today's physical only). */
export function buildStockChangesFeed(audit: Obj[], physical: Obj[], period: HomePeriod, filter: FeedFilter, now = new Date()): Obj[] {
  const range = homePeriodRange(period, now)
  let out = [...audit, ...normalizePhysicalRows(physical)].filter((r) => {
    const at = parseAuditTimestamp(r)
    return at != null && at >= range.start && at < range.end
  })
  if (filter === 'todayPhysical') {
    const day = now.toDateString()
    out = out.filter((r) => isPhysicalFloorRow(r) && parseAuditTimestamp(r)?.toDateString() === day)
  }
  return newestFirst(out)
}

export interface FeedRowView { name: string; subtitle: string; trailing: string; tone: 'teal' | 'warning' | 'success' | 'error'; physical: boolean; up: boolean; itemId: string | null }
const jm = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const oneDp = (v: number) => (v === Math.round(v) ? String(Math.round(v)) : v.toFixed(1))

/** StockChangesTab itemBuilder. */
export function feedRowView(r: Obj, now = new Date()): FeedRowView {
  const physical = isPhysicalFloorRow(r)
  const name = String(r.item_name ?? r.catalog_item_name ?? 'Item')
  const isBill = !physical && r.adjustment_type === 'purchase' && Math.abs(auditQtyDelta(r)) < 0.001
  const delta = physical ? num(r.difference_qty ?? auditQtyDelta(r)) : auditQtyDelta(r)
  const reason = physical
    ? 'Physical stock'
    : isBill ? String(r.reason ?? 'Purchase bill') : String(r.reason ?? r.adjustment_type ?? 'Update').replace(/^Purchase received \((.+)\)$/, 'Received $1')
  const at = parseAuditTimestamp(r) ?? now
  const by = String(r.updated_by_name ?? r.counted_by_name ?? r.user_name ?? '')
  let trailing: string
  if (isBill) trailing = 'Bill'
  else if (physical) {
    const unit = String(r.stock_unit ?? r.unit ?? '').trim()
    trailing = `${oneDp(num(r.counted_qty ?? r.new_qty))}${unit ? ` ${unit}` : ''}`
  } else trailing = `${delta >= 0 ? '+' : ''}${oneDp(delta)}`
  const itemId = String(r.item_id ?? r.catalog_item_id ?? '') || null
  return {
    name, physical, up: delta >= 0, itemId, trailing,
    subtitle: `${reason} · ${jm(at)}${by ? ` · ${by}` : ''}`,
    tone: physical ? 'teal' : isBill ? 'warning' : delta >= 0 ? 'success' : 'error',
  }
}

/** mergeStockActivityRows: audit + normalized physical rows, newest first (no period window). */
export const buildStockChangesFeedRaw = (audit: Obj[], physical: Obj[]): Obj[] => newestFirst([...audit, ...normalizePhysicalRows(physical)])
