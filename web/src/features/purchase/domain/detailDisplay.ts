/**
 * Display helpers for purchase_detail_page.dart (+ trade_purchase_rate_display.dart, dynamic_unit_label_engine.dart,
 * unit_classifier.dart, purchase_detail_summary_strip.dart). Totals shown as money come from the server
 * (total_amount, line_total, total_line_profit, remaining); the charges breakdown restates the stored header terms.
 */
import { lineKg, purchasePackSummary } from './packDisplay'
import { isDeliveryCommitted, type TradePurchase, type TradePurchaseLine } from './tradePurchase'

const inr2f = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const inr0f = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 0 })
export const inr = (n: number, fractionDigits: 0 | 2 = 2) => (fractionDigits === 0 ? inr0f : inr2f).format(n)

/* dynamic_unit_label_engine.dart */
export function effectiveRateContext(l: TradePurchaseLine): Record<string, unknown> {
  if (l.rateContext && Object.keys(l.rateContext).length) return l.rateContext
  const u = l.unit.trim().toLowerCase()
  let dim: string
  if (u === 'bag' || u === 'sack') dim = 'bag'
  else if (u === 'kg' || u === 'kgs') dim = 'kg'
  else if (u === 'box') dim = 'box'
  else if (u === 'tin') dim = 'tin'
  else if (['pcs', 'piece', 'pkt', 'packet'].includes(u)) dim = 'pcs'
  else dim = u || 'unit'
  const wp = (l.kgPerUnit ?? 0) > 0 && (l.landingCostPerKg ?? 0) > 0
  return { purchase_rate_dim: dim, selling_rate_dim: dim, qty_dim: dim, weight_priced_gross: wp, line_unit: l.unit }
}
const dimOf = (v: unknown) => (v == null ? 'unit' : String(v))
export const purchaseRateSuffix = (l: TradePurchaseLine) => dimOf(effectiveRateContext(l).purchase_rate_dim)
export const sellingRateSuffix = (l: TradePurchaseLine) => dimOf(effectiveRateContext(l).selling_rate_dim)

/* trade_purchase_rate_display.dart */
const isWeightPriced = (l: TradePurchaseLine) => (l.kgPerUnit ?? 0) > 0 && (l.landingCostPerKg ?? 0) > 0
function fallbackUnitRate(l: TradePurchaseLine): number | null {
  if (l.landingCost > 0) return null
  const total = l.lineTotal
  if (total == null || total <= 0 || l.qty <= 0) return null
  return total / l.qty
}
export function displayPurchaseRate(l: TradePurchaseLine): number {
  if (purchaseRateSuffix(l) === 'kg' && isWeightPriced(l)) return l.landingCostPerKg!
  if (l.landingCost > 0) return l.landingCost
  return fallbackUnitRate(l) ?? 0
}
export function displaySellingRate(l: TradePurchaseLine): number | null {
  const sp = l.sellingRate ?? l.sellingCost
  if (sp == null || sp <= 0) return null
  const dim = sellingRateSuffix(l)
  if (dim === 'kg' && isWeightPriced(l)) return sp / l.kgPerUnit!
  const u = l.unit.trim().toLowerCase()
  if (dim === 'kg' && (u === 'kg' || u === 'kgs')) return sp
  if (dim === 'kg' && ['bag', 'sack', 'box', 'tin'].includes(u) && (l.kgPerUnit ?? 0) > 0) return sp / l.kgPerUnit!
  return sp
}

/* TradePurchaseLine getters (trade_purchase_models.dart) */
export function landingGross(l: TradePurchaseLine): number {
  if (l.lineLandingGross != null) return l.lineLandingGross
  const landing = l.purchaseRate ?? l.landingCost
  if (isWeightPriced(l) && Math.abs(l.kgPerUnit! * l.landingCostPerKg! - landing) <= 0.05 + 1e-9) return l.qty * l.kgPerUnit! * l.landingCostPerKg!
  return l.qty * landing
}
export function sellingGross(l: TradePurchaseLine): number {
  const rate = l.sellingRate ?? l.sellingCost
  if (rate == null) return 0
  if (isWeightPriced(l)) {
    const r = rate / l.landingCostPerKg!
    if (r >= 0.5 && r <= 2) return l.qty * l.kgPerUnit! * rate
  }
  return l.qty * rate
}
/** _effectiveLineProfit: server `profit` first. */
export function effectiveLineProfit(l: TradePurchaseLine): number | null {
  if (l.profit != null) return l.profit
  if ((l.sellingRate ?? l.sellingCost) == null) return null
  return sellingGross(l) - landingGross(l)
}

/** _lineRateLabels */
export function lineRateLabels(l: TradePurchaseLine): { purchase: string; selling: string } {
  const purchase = `${inr(displayPurchaseRate(l))}/${purchaseRateSuffix(l)}`
  const sk = displaySellingRate(l)
  if (sk != null) return { purchase, selling: `${inr(sk)}/${sellingRateSuffix(l)}` }
  if (isWeightPriced(l)) {
    const kgQty = l.qty * l.kgPerUnit!
    if (kgQty > 1e-9) return { purchase, selling: `${inr(sellingGross(l) / kgQty)}/${sellingRateSuffix(l)}` }
  }
  return { purchase, selling: '—' }
}

/* unit_classifier.dart → _unitClassificationHint */
export function unitClassificationHint(l: TradePurchaseLine): string {
  const line = l.unit.trim()
  const cat = (l.defaultPurchaseUnit ?? l.defaultUnit ?? '').trim()
  const effU = (line || cat).toUpperCase()
  if (effU === 'KG') return 'Class: single pack'
  const m = /(\d+(?:\.\d+)?)\s*KG/i.exec(l.itemName)
  const kgFromName = m ? Number(m[1]) : null
  const kgOk = kgFromName != null && kgFromName > 0
  const nameUp = l.itemName.toUpperCase()
  const single = () => (kgOk ? `Class: single pack (${kgFromName} kg)` : 'Class: single pack')
  if (kgOk && (nameUp.includes('BAG') || cat.toUpperCase() === 'BAG' || effU === 'BAG' || effU === 'SACK')) return 'Class: weight bag'
  if (['BOX', 'CTN', 'CARTON', 'TIN'].some((w) => nameUp.includes(w))) return single()
  if (['PCS', 'PIECE', 'PIECES'].includes(effU)) return single()
  if ((effU === 'BAG' || effU === 'SACK') && (l.defaultKgPerBag ?? 0) > 0) return 'Class: weight bag'
  return single()
}

/* purchase_detail_summary_strip.dart */
const kgFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
function weightParts(a: { totalKg: number; totalBags: number; totalBox: number; totalTin: number }) {
  const parts: string[] = []
  if (a.totalKg > 1e-6) parts.push(`${kgFmt.format(a.totalKg)} KG`)
  if (a.totalBags > 1e-6) parts.push(`${kgFmt.format(a.totalBags)} BAG`)
  if (a.totalBox > 1e-6) parts.push(`${kgFmt.format(a.totalBox)} BOX`)
  if (a.totalTin > 1e-6) parts.push(`${kgFmt.format(a.totalTin)} TIN`)
  return parts
}
export function formatSummaryWeight(a: Parameters<typeof weightParts>[0]): string {
  const p = weightParts(a)
  return p.length === 0 ? '—' : p.join(' + ')
}
export function formatSummaryWeightSecondary(a: Parameters<typeof weightParts>[0]): string | null {
  const p = weightParts(a)
  return p.length <= 1 ? null : p.slice(1).join(' · ')
}

/** Line money as the server stored it (line_total); landing gross only for legacy rows without it. */
export const lineInclusive = (l: TradePurchaseLine) => l.lineTotal ?? landingGross(l)
/** Line weight: server total_weight first. */
export const lineWeightKg = (l: TradePurchaseLine) => (l.totalWeight != null && l.totalWeight > 0 ? l.totalWeight : lineKg(l))

/** Header commission as stored on the bill — same rule as backend `_header_commission_rupees`. */
export function headerCommission(p: TradePurchase, afterHeader: number): number {
  let mode = (p.commissionMode || 'percent').trim().toLowerCase()
  if (!['percent', 'flat_invoice', 'flat_kg', 'flat_bag', 'flat_box', 'flat_tin'].includes(mode)) mode = 'percent'
  const r2 = (v: number) => Math.round(v * 100) / 100
  if (mode === 'percent') {
    const c = p.commissionPercent ?? 0
    return c <= 0 ? 0 : r2((afterHeader * Math.min(100, c)) / 100)
  }
  const money = p.commissionMoney ?? 0
  if (money <= 0) return 0
  if (mode === 'flat_invoice') return r2(money)
  const units = (set: string[]) => p.lines.filter((l) => set.includes(l.unit.trim().toLowerCase())).reduce((s, l) => s + l.qty, 0)
  const basis =
    mode === 'flat_kg' ? p.lines.reduce((s, l) => s + lineWeightKg(l), 0)
    : mode === 'flat_bag' ? units(['bag', 'sack'])
    : mode === 'flat_box' ? units(['box'])
    : units(['tin'])
  return basis <= 0 ? 0 : r2(money * basis)
}

export interface DetailAgg {
  linesInclusive: number
  discountRupeeEffect: number
  headerDiscountPct: number
  freight: number
  freightIncluded: boolean
  commission: number
  billty: number
  delivered: number
  totalKg: number
  totalBags: number
  totalBox: number
  totalTin: number
  sumProfit: number
}

/** _buildAgg. The bill amount itself is `p.totalAmount` (server). */
export function buildAgg(p: TradePurchase): DetailAgg {
  let linesInclusive = 0, profit = 0, kg = 0, bags = 0, boxes = 0, tins = 0
  for (const l of p.lines) {
    linesInclusive += lineInclusive(l)
    profit += effectiveLineProfit(l) ?? 0
    kg += lineWeightKg(l)
    const raw = l.unit.trim().toLowerCase()
    const u = raw === 'sack' ? 'bag' : raw
    if (u === 'bag') bags += l.qty
    else if (u === 'box') boxes += l.qty
    else if (u === 'tin') tins += l.qty
  }
  if (p.totalLineProfit != null) profit = p.totalLineProfit
  const hdr = Math.min(100, Math.max(0, p.discount ?? 0))
  const afterHd = hdr <= 0 ? linesInclusive : linesInclusive - linesInclusive * (hdr / 100)
  const included = p.freightType === 'included'
  return {
    linesInclusive,
    discountRupeeEffect: linesInclusive - afterHd,
    headerDiscountPct: hdr,
    freight: (p.freightAmount ?? 0) > 0 && !included ? p.freightAmount! : 0,
    freightIncluded: included,
    commission: headerCommission(p, afterHd),
    billty: p.billtyRate ?? 0,
    delivered: p.deliveredRate ?? 0,
    totalKg: kg,
    totalBags: bags,
    totalBox: boxes,
    totalTin: tins,
    sumProfit: profit,
  }
}

/** purchase_detail_header.dart due badge */
export function dueBadge(p: TradePurchase, now = new Date()): { text: string; tone: 'error' | 'warning' | 'info' } | null {
  if (!p.dueDate || ['paid', 'cancelled'].includes(p.derivedStatus)) return null
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const d = new Date(p.dueDate.getFullYear(), p.dueDate.getMonth(), p.dueDate.getDate()).getTime()
  const diff = Math.round((d - t) / 86_400_000)
  if (diff < 0) return { text: `Overdue by ${-diff}d`, tone: 'error' }
  if (diff === 0) return { text: 'Due today', tone: 'warning' }
  return { text: `Due in ${diff}d`, tone: 'info' }
}

/** formatStockQtyNumber */
export function formatStockQtyNumber(n: number): string {
  const r = Math.round(n)
  if (Math.abs(n - r) < 0.001) return r.toLocaleString('en-IN')
  const s = n.toFixed(2)
  return s.endsWith('0') ? s.slice(0, -1) : s
}

/** What deleting this bill does to stock, in plain words. */
export function deleteWarning(p: TradePurchase): string {
  const pack = purchasePackSummary(p)
  return isDeliveryCommitted(p) ? `${p.humanId}: ${pack || 'its goods'} will be removed from System stock.` : `${p.humanId} was not received, so stock does not change.`
}
