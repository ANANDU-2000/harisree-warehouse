/**
 * Port of _fetchHomeWarehouseActivity (core/providers/home_owner_dashboard_providers.dart) + core/utils/home_activity_units.dart
 * + purchase_units_subtitle.dart + stock_audit_rows.dart. Merges trade purchases, GET /stock/audit/recent and
 * (full page only) GET /stock/staff-purchases into one period-filtered, newest-first list.
 */
import { api, bizPath } from '@/api/client'
import { homeFmtQty, packWord } from './homeData'

type Obj = Record<string, unknown>
const num = (v: unknown): number => { const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN; return Number.isFinite(n) ? n : 0 }
const numOrNull = (v: unknown): number | null => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null }
const str = (v: unknown): string | null => { const s = v == null ? '' : String(v).trim(); return s ? s : null }

export interface HomeActivityItem {
  kind: string
  title: string
  subtitle: string
  at: Date
  amountInr: number | null
  routeId: string | null
  actor: string | null
  createdBy: string | null
  qtyChange: string | null
  humanId: string | null
  unitsLine: string | null
  verifiedBy: string | null
  supplierName: string | null
}
export const isPurchaseDelivery = (i: HomeActivityItem) => i.kind === 'delivery_verified' || i.title.startsWith('Delivery committed')

/* ---- units (purchase_units_subtitle.dart / home_activity_units.dart) ---- */
export function unitsSubtitleFromMap(m: Obj): string {
  const parts: string[] = []
  const bags = num(m.total_bags ?? m.bags), boxes = num(m.total_boxes ?? m.boxes), tins = num(m.total_tins ?? m.tins), kg = num(m.total_kg ?? m.kg)
  if (bags > 0) parts.push(`${homeFmtQty(bags)} ${packWord('BAG', bags)}`)
  if (boxes > 0) parts.push(`${homeFmtQty(boxes)} ${packWord('BOX', boxes)}`)
  if (tins > 0) parts.push(`${homeFmtQty(tins)} ${packWord('TIN', tins)}`)
  if (kg > 0) parts.push(`${homeFmtQty(kg)} KG`)
  if (parts.length) return parts.join(' · ')
  const qty = num(m.total_qty ?? m.qty), unit = String(m.unit ?? '')
  return qty > 0 && unit ? `${homeFmtQty(qty)} ${unit.toUpperCase()}` : ''
}

export function unitsSubtitleFromLines(lines: unknown[]): string {
  let bags = 0, boxes = 0, tins = 0, kg = 0
  const misc = new Map<string, number>()
  for (const raw of lines) {
    if (!raw || typeof raw !== 'object') continue
    const m = raw as Obj
    const qty = num(m.qty)
    if (qty <= 0) continue
    const ut = String(m.unit_type ?? m.unit ?? '').trim().toLowerCase()
    const u = ut === 'sack' ? 'bag' : ut
    const tw = numOrNull(m.total_weight)
    if (u === 'bag' || u === 'box' || u === 'tin') {
      if (u === 'bag') bags += qty; else if (u === 'box') boxes += qty; else tins += qty
      if (tw != null && tw > 0) kg += tw
    } else if (u === 'kg' || u === 'kilogram') kg += qty
    else if (tw != null && tw > 0) kg += tw
    else {
      const kpu = numOrNull(m.kg_per_unit ?? m.weight_per_unit)
      if (kpu != null && kpu > 0) kg += qty * kpu
      else { const ru = String(m.unit ?? '').trim().toLowerCase(); if (ru) misc.set(ru, (misc.get(ru) ?? 0) + qty) }
    }
  }
  const miscLine = [...misc].map(([k, v]) => `${homeFmtQty(v)} ${k.toUpperCase()}`).join(' · ')
  const base = unitsSubtitleFromMap({ total_bags: bags, total_boxes: boxes, total_tins: tins, total_kg: kg })
  if (base) {
    if (misc.size) return `${base} · ${miscLine}`
    if (lines.length === 1 && boxes <= 0 && tins <= 0 && bags === 1 && kg > 0) return `${homeFmtQty(kg)} KG`
    return base
  }
  return miscLine
}

export function purchaseActivityUnitsLine(p: Obj): string | null {
  if (Array.isArray(p.lines) && p.lines.length) { const l = unitsSubtitleFromLines(p.lines); if (l) return l }
  const m = unitsSubtitleFromMap(p)
  return m || null
}

export function stockAuditActivityUnitsLine(a: Obj): string | null {
  let delta = numOrNull(a.delta_qty ?? a.qty_change ?? a.change)
  delta ??= num(a.new_qty) - num(a.old_qty)
  if (Math.abs(delta) < 0.001) return null
  const sign = delta >= 0 ? '+' : '-'
  const qty = homeFmtQty(Math.abs(delta))
  const unit = String(a.unit ?? a.stock_unit ?? '').trim()
  if (unit) return `${sign}${qty} ${unit.toUpperCase()}`
  const item = str(a.item_name)
  return item ? `${sign}${qty} · ${item}` : `${sign}${qty}`
}

function normSeg(seg: string): string {
  let t = seg.trim()
  if (t.startsWith('+') || t.startsWith('-')) t = t.slice(1).trim()
  const m = /^([\d.,]+)\s+(.+)$/.exec(t)
  if (!m) return t.toLowerCase()
  let unit = m[2]!.trim().toLowerCase()
  if (unit === 'bags' || unit === 'sacks') unit = 'bag'
  if (unit === 'boxes') unit = 'box'
  if (unit === 'tins') unit = 'tin'
  if (unit === 'kilogram' || unit === 'kilograms') unit = 'kg'
  return `${m[1]!.replaceAll(',', '')} ${unit}`
}
export function dedupeActivityUnitsLine(raw: string | null | undefined): string {
  const t = raw?.trim()
  if (!t) return ''
  const seen = new Set<string>(), out: string[] = []
  for (const part of t.split('·')) {
    const p = part.trim()
    if (!p) continue
    const n = normSeg(p)
    if (!n || seen.has(n)) continue
    seen.add(n)
    out.push(p.startsWith('+') || p.startsWith('-') ? p.slice(1).trim() : p)
  }
  return out.join(' · ')
}
const unitsOrNull = (raw: string | null) => dedupeActivityUnitsLine(raw) || null
function unitsQuality(line: string | null): number {
  const u = line?.trim()
  if (!u) return 0
  let s = u.length
  if (!u.includes('+') && !u.includes('-')) s += 20
  if (u.split('·').map((p) => p.trim()).filter(Boolean).length === 1) s += 8
  return s
}
export function deliveryUnitsLabel(unitsLine: string | null, qtyChange: string | null): string {
  const line = dedupeActivityUnitsLine(unitsLine)
  if (line) return line
  const qc = qtyChange?.trim()
  if (!qc || /^PUR-/i.test(qc)) return '—'
  return qc
}
const rowScore = (i: HomeActivityItem) =>
  (i.unitsLine?.trim() ? 4 : 0) + (i.verifiedBy?.trim() ? 2 : 0) + (i.amountInr != null && i.amountInr > 0 ? 2 : 0) + (i.supplierName?.trim() ? 1 : 0)

/* ---- helpers ---- */
function parseAt(raw: unknown): Date | null {
  if (raw == null) return null
  const s = String(raw)
  // A bare day is a day here. A time without a zone is the server's, and the server keeps UTC.
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00`) : new Date(/T\d/.test(s) && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s) ? `${s}Z` : s)
  return Number.isNaN(d.getTime()) ? null : d
}
const auditAt = (row: Obj) => {
  for (const k of ['updated_at', 'counted_at', 'created_at', 'audited_at', 'at', 'on']) { const d = parseAt(row[k]); if (d) return d }
  return null
}
const purchaseCreatedBy = (p: Obj) => str(p.created_by_name) ?? str(p.user_name) ?? str(p.staff_name)
function purchaseVerifiedBy(p: Obj): string | null {
  const v = str(p.staff_verified_by_name)
  if (v) return v
  const m = /Verified by ([^|\n]+)/i.exec(String(p.delivery_notes ?? ''))
  return m ? str(m[1]) : null
}
function parseReceivedReason(a: Obj): { humanId: string; purchaseId: string | null } | null {
  const m = /^Purchase received \((.+)\)$/.exec(String(a.reason ?? '').trim())
  const hid = m?.[1]?.trim()
  if (!hid) return null
  const meta = a.metadata && typeof a.metadata === 'object' ? (a.metadata as Obj) : null
  return { humanId: hid, purchaseId: str(meta?.purchase_id) ?? str(a.source_id) ?? str(a.purchase_id) }
}
function kindFromAdjustment(t0: string | null): string {
  const t = (t0 ?? '').toLowerCase()
  if (t.includes('physical') || t.includes('count')) return 'physical_count'
  if (t.includes('opening')) return 'opening_stock_set'
  if (t.includes('correct')) return 'stock_correction'
  if (t.includes('damage')) return 'damage'
  if (t.includes('reorder')) return 'reorder_created'
  return 'stock'
}
function titleFromAdjustment(t0: string | null, item: string): string {
  const t = (t0 ?? '').toLowerCase()
  if (t.includes('physical') || t.includes('count')) return 'Physical stock updated'
  if (t.includes('opening')) return 'Opening stock set'
  if (t.includes('correct')) return 'Stock corrected'
  if (t.includes('damage')) return 'Damage recorded'
  if (t.includes('reorder')) return 'Reorder logged'
  return item
}
function purchaseIndex(items: HomeActivityItem[], purchaseId: string | null, humanId: string | null): number {
  if (purchaseId) { const i = items.findIndex((x) => x.routeId === purchaseId); if (i >= 0) return i }
  if (!humanId) return -1
  return items.findIndex((x) => x.humanId === humanId && (x.kind === 'purchase' || x.kind === 'delivery_verified'))
}
function mergeDeliveryGroup(group: HomeActivityItem[]): HomeActivityItem {
  if (group.length === 1) { const only = group[0]!; const u = dedupeActivityUnitsLine(only.unitsLine); return u ? { ...only, unitsLine: u } : only }
  group.sort((a, b) => b.at.getTime() - a.at.getTime())
  let best = group[0]!
  for (const g of group) if (rowScore(g) > rowScore(best)) best = g
  let bestUnits: string | null = null, us = -1
  for (const g of group) { const u = g.unitsLine?.trim(); if (!u) continue; const s = unitsQuality(u); if (s > us) { us = s; bestUnits = u } }
  let verifiedBy = best.verifiedBy?.trim() || null, createdBy = best.createdBy?.trim() || null, supplierName = best.supplierName?.trim() || null
  let amountInr = best.amountInr
  for (const g of group) {
    verifiedBy ||= g.verifiedBy?.trim() || null
    createdBy ||= g.createdBy?.trim() || g.actor?.trim() || null
    supplierName ||= g.supplierName?.trim() || null
    if ((amountInr == null || amountInr <= 0) && g.amountInr != null && g.amountInr > 0) amountInr = g.amountInr
  }
  const units = dedupeActivityUnitsLine(bestUnits ?? best.unitsLine)
  return { ...best, unitsLine: units || best.unitsLine, verifiedBy: verifiedBy ?? best.verifiedBy, createdBy: createdBy ?? best.createdBy, supplierName: supplierName ?? best.supplierName, amountInr: amountInr ?? best.amountInr }
}

const KEEP = new Set(['purchase', 'delivery_verified', 'stock_quick_purchase', 'physical_count', 'opening_stock_set', 'stock_correction', 'reorder_created'])

/** Pure merge — same order and rules as the Dart builder. */
export function buildWarehouseActivity(
  purchases: Obj[], audits: Obj[], staffPurchases: Obj[], range: { start: Date; end: Date }, maxItems: number,
): HomeActivityItem[] {
  const inRange = (d: Date) => d >= range.start && d < range.end
  const items: HomeActivityItem[] = []
  const seen = new Set<string>()
  for (const p of purchases) {
    const id = String(p.id ?? '')
    if (id) { if (seen.has(id)) continue; seen.add(id) }
    // A bill has only a day. Entered on that same day, its real time puts it in the right place among the other things done.
    const day = parseAt(p.purchase_date ?? p.created_at), made = parseAt(p.created_at)
    const at = day && made && day.toDateString() === made.toDateString() ? made : day
    if (!at || !inRange(at)) continue
    const delivered = p.is_delivered === true || String(p.delivery_status ?? '').toLowerCase() === 'stock_committed'
    const by = purchaseCreatedBy(p)
    items.push({
      kind: delivered ? 'delivery_verified' : 'purchase', title: delivered ? 'Delivery verified' : 'Purchase bill added',
      subtitle: String(p.supplier_name ?? p.human_id ?? p.invoice_number ?? 'Purchase'),
      actor: by, createdBy: by, humanId: str(p.human_id), unitsLine: unitsOrNull(purchaseActivityUnitsLine(p)),
      verifiedBy: delivered ? purchaseVerifiedBy(p) : null, supplierName: str(p.supplier_name), at,
      amountInr: numOrNull(p.total_amount ?? p.bill_total), routeId: id || null, qtyChange: null,
    })
  }
  for (const a of audits) {
    const at = auditAt(a)
    if (!at || !inRange(at)) continue
    const itemName = String(a.item_name ?? 'Item')
    const adj = str(a.adjustment_type)
    const received = parseReceivedReason(a)
    if (received) {
      const pid = received.purchaseId ?? ''
      const linked = (pid && seen.has(pid)) || purchaseIndex(items, null, received.humanId) >= 0
      if (linked) {
        const idx = purchaseIndex(items, pid || null, received.humanId)
        if (idx >= 0) {
          const ex = items[idx]!
          const merged = dedupeActivityUnitsLine(ex.unitsLine?.trim() ? ex.unitsLine : stockAuditActivityUnitsLine(a))
          items[idx] = { ...ex, verifiedBy: ex.verifiedBy?.trim() ? ex.verifiedBy : str(a.updated_by_name), unitsLine: merged || null }
        }
        continue
      }
    }
    const who = str(a.updated_by_name) ?? str(a.updated_by) ?? str(a.user_name)
    items.push({
      kind: received ? 'delivery_verified' : kindFromAdjustment(adj),
      title: received ? `Delivery committed — ${received.humanId}` : titleFromAdjustment(adj, itemName),
      subtitle: itemName, humanId: received?.humanId ?? null, unitsLine: unitsOrNull(stockAuditActivityUnitsLine(a)),
      verifiedBy: who, at, routeId: received?.purchaseId || str(a.item_id), actor: who, createdBy: str(a.updated_by_name),
      amountInr: null, qtyChange: null, supplierName: null,
    })
  }
  for (const p of staffPurchases) {
    const at = parseAt(p.created_at)
    if (!at || !inRange(at)) continue
    const qty = num(p.qty), unit = String(p.unit ?? '').toUpperCase()
    const qc = qty > 0 ? `+${homeFmtQty(qty)} ${unit}`.trim() : null
    items.push({
      kind: 'stock_quick_purchase', title: 'Purchase quantity added', subtitle: String(p.item_name ?? 'Item'), unitsLine: qc, at,
      routeId: str(p.item_id), actor: str(p.created_by_name), qtyChange: qc, createdBy: null, humanId: null, verifiedBy: null, supplierName: null, amountInr: null,
    })
  }
  const kept = items.filter((i) => KEEP.has(i.kind))
  const out: HomeActivityItem[] = []
  const groups = new Map<string, HomeActivityItem[]>()
  for (const i of kept) {
    const hid = i.humanId?.trim()
    if (i.kind === 'delivery_verified' && hid) { const g = groups.get(hid) ?? []; g.push(i); groups.set(hid, g) } else out.push(i)
  }
  for (const g of groups.values()) out.push(mergeDeliveryGroup(g))
  out.sort((a, b) => b.at.getTime() - a.at.getTime())
  return out.slice(0, maxItems)
}

/** formatPurchaseHumanDate */
export function humanDate(d: Date, now = new Date()): string {
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate()), b = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const diff = Math.round((b.getTime() - a.getTime()) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return dmy(d)
}
export const dmy = (d: Date) => `${d.getDate()} ${d.toLocaleString('en-US', { month: 'short' })} ${d.getFullYear()}`

/* ---- API ---- */
export const stockAuditRecent = (bid: string, signal?: AbortSignal) => api<Obj[]>(bizPath(bid, '/stock/audit/recent'), { signal, query: { limit: 250 } })
export const staffPurchaseLogs = (bid: string, signal?: AbortSignal) => api<Obj[]>(bizPath(bid, '/stock/staff-purchases'), { signal, query: { limit: 30 } })
export const periodTradePurchases = (bid: string, from: string, to: string, signal?: AbortSignal) =>
  api<Obj[]>(bizPath(bid, '/trade-purchases'), { signal, query: { limit: 60, offset: 0, status: 'all', purchase_from: from, purchase_to: to } })
