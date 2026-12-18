/** Ported from redesign-v2 core/utils/line_display.dart + core/reporting/trade_report_aggregate.dart (history subset). */
import type { TradePurchase, TradePurchaseLine } from './tradePurchase'

export type PackKind = 'bag' | 'box' | 'tin'
const fmt0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })
const fmt2 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
const isWhole = (v: number) => Math.abs(v - Math.round(v)) < 1e-6
const intLike = (v: number) => (v < 1e-9 ? '0' : isWhole(v) ? fmt0.format(Math.round(v)) : fmt2.format(v))
const KG_UNITS = ['kg', 'kgs', 'kilogram', 'kilograms']

export function classifyPackKind(l: TradePurchaseLine): PackKind | null {
  const u = l.unit.trim().toUpperCase()
  if (u.includes('BAG') || u.includes('SACK')) return 'bag'
  if (u.includes('BOX')) return 'box'
  if (u.includes('TIN')) return 'tin'
  return null
}

export function lineKg(l: TradePurchaseLine): number {
  const k = classifyPackKind(l)
  if (k !== 'bag' || l.qty <= 0) return 0
  if (l.kgPerUnit && l.kgPerUnit > 0) return l.qty * l.kgPerUnit
  return l.totalWeight && l.totalWeight > 0 ? l.totalWeight : 0
}

function inferPackSizeKgFromName(name: string): number | null {
  const m = /(\d{1,3}(?:\.\d{1,2})?)\s*KG\b/.exec(name.toUpperCase())
  if (!m) return null
  const v = Number(m[1])
  return v > 0 && v <= 500 ? v : null
}

export function effectivePack(l: TradePurchaseLine): { kind: PackKind; packQty: number; kg: number } | null {
  const pk = classifyPackKind(l)
  if (pk) return { kind: pk, packQty: l.qty, kg: lineKg(l) }
  if (!KG_UNITS.includes(l.unit.trim().toLowerCase())) return null
  const size = inferPackSizeKgFromName(l.itemName)
  if (!size || l.qty <= 1e-9) return null
  return { kind: 'bag', packQty: l.qty / size, kg: l.qty }
}

export function formatPackagedQty(unit: string, pieces: number, kg = 0): string {
  const u = unit.trim().toLowerCase()
  const kgFmt = (k: number) => `${isWhole(k) ? fmt0.format(Math.round(k)) : fmt2.format(k)} KG`
  if (u === 'bag' || u === 'sack') {
    const b = `${intLike(pieces)} ${pieces === 1 ? 'BAG' : 'BAGS'}`
    return kg > 1e-9 ? `${kgFmt(kg)} • ${b}` : b
  }
  if (u === 'box') return `${intLike(pieces)} ${pieces === 1 ? 'BOX' : 'BOXES'}`
  if (u === 'tin') return `${intLike(pieces)} ${pieces === 1 ? 'TIN' : 'TINS'}`
  if (KG_UNITS.includes(u)) return kgFmt(pieces)
  return pieces > 1e-9 ? intLike(pieces) : '-'
}

const qtyStr = (q: number) => (q === Math.round(q) ? String(Math.round(q)) : q.toFixed(q >= 100 ? 0 : 2))
const kgStr = (kg: number) => (kg <= 0 ? '' : `${isWhole(kg) ? fmt0.format(Math.round(kg)) : fmt2.format(kg)} kg`)

/** formatLineQtyWeight: count first, then total kg. */
export function formatLineQtyWeight(qty: number, unit: string, kgPerUnit?: number | null, totalWeightKg?: number | null): string {
  const u = unit.trim().toLowerCase()
  const uDisp = unit.trim() || 'unit'
  const packed = u === 'bag' || u === 'sack' || u === 'box' || u === 'tin'
  let totalKg: number | null = null
  if (totalWeightKg && totalWeightKg > 1e-9) totalKg = totalWeightKg
  else if (packed && kgPerUnit && kgPerUnit > 1e-9) totalKg = qty * kgPerUnit
  else if ([...KG_UNITS, 'quintal', 'qtl'].includes(u)) totalKg = qty
  if (packed) {
    const one = qtyStr(qty) === '1'
    const name = { bag: one ? 'bag' : 'bags', sack: one ? 'sack' : 'sacks', box: one ? 'box' : 'boxes', tin: one ? 'tin' : 'tins' }[u as 'bag']
    return totalKg && totalKg > 1e-9 ? `${qtyStr(qty)} ${name} • ${kgStr(totalKg)}` : `${qtyStr(qty)} ${name}`
  }
  if (totalKg && totalKg > 1e-9) return kgStr(totalKg)
  return `${qtyStr(qty)} ${uDisp}`
}

interface Acc { bags: number; boxes: number; tins: number; looseKg: number; bagKg: number }
const newAcc = (): Acc => ({ bags: 0, boxes: 0, tins: 0, looseKg: 0, bagKg: 0 })
function accumulate(ln: TradePurchaseLine, t: Acc) {
  const eff = effectivePack(ln)
  if (eff) {
    if (eff.kind === 'bag') { t.bags += eff.packQty; t.bagKg += eff.kg }
    else if (eff.kind === 'box') t.boxes += eff.packQty
    else t.tins += eff.packQty
    return
  }
  if ([...KG_UNITS, 'quintal', 'qtl'].includes(ln.unit.trim().toLowerCase())) t.looseKg += ln.qty
}

export function purchasePackKinds(p: TradePurchase): Set<PackKind> {
  const s = new Set<PackKind>()
  for (const ln of p.lines) { const e = effectivePack(ln); if (e) s.add(e.kind) }
  return s
}

export type PackKindFilter = 'bag' | 'box' | 'tin' | 'mixed'
export function matchesPackKindFilter(p: TradePurchase, key: PackKindFilter | null): boolean {
  if (!key) return true
  const k = purchasePackKinds(p)
  if (key === 'mixed') return k.size > 1
  return k.size === 1 && k.has(key)
}

export function purchasePackSummary(p: TradePurchase): string {
  const t = newAcc()
  p.lines.forEach((ln) => accumulate(ln, t))
  const parts: string[] = []
  const kg = t.bagKg + t.looseKg
  if (t.bags > 1e-6) parts.push(kg > 1e-6 ? formatLineQtyWeight(t.bags, 'bag', null, kg) : formatPackagedQty('bag', t.bags))
  else if (t.looseKg > 1e-6) parts.push(formatPackagedQty('kg', t.looseKg))
  if (t.boxes > 1e-6) parts.push(formatPackagedQty('box', t.boxes))
  if (t.tins > 1e-6) parts.push(formatPackagedQty('tin', t.tins))
  return parts.join(' • ')
}

export function purchaseItemHeadline(p: TradePurchase): string {
  if (p.lines.length) return p.lines.length === 1 ? p.lines[0]!.itemName : `${p.lines.length} items`
  if (p.itemsCount > 0) return p.itemsCount === 1 ? '1 item' : `${p.itemsCount} items`
  return ''
}

export interface RangeStats { purchaseCount: number; totalInr: number; bags: number; boxes: number; tins: number; kg: number }
const dayKey = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
export function computeRangeStats(list: TradePurchase[], from: Date, to: Date): RangeStats {
  const s = dayKey(from), e = dayKey(to)
  const t = newAcc()
  let count = 0, total = 0
  for (const p of list) {
    const d = dayKey(p.purchaseDate)
    if (d < s || d > e) continue
    count++
    total += p.totalAmount
    p.lines.forEach((ln) => accumulate(ln, t))
  }
  return { purchaseCount: count, totalInr: total, bags: t.bags, boxes: t.boxes, tins: t.tins, kg: t.bagKg + t.looseKg }
}

export function formatRangePackLine(s: RangeStats): string {
  const parts: string[] = []
  if (s.bags > 1e-6) parts.push(`${fmt0.format(Math.round(s.bags))} bags`)
  if (s.boxes > 1e-6) parts.push(`${fmt0.format(Math.round(s.boxes))} boxes`)
  if (s.tins > 1e-6) parts.push(`${fmt0.format(Math.round(s.tins))} tins`)
  if (s.kg > 1e-6) parts.push(`${isWhole(s.kg) ? fmt0.format(Math.round(s.kg)) : fmt2.format(s.kg)}kg`)
  return parts.length ? parts.join(' • ') : '—'
}
