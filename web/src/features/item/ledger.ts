/**
 * Port of purchase_providers.dart ledger flatten (LedgerLineRow, ledgerFlattenPurchasesIntoRows, search/visible-cap rules)
 * and calc_engine ledgerTradeLineWeightKg / ledgerLineDisplayRate, for the item purchase history screen.
 */
import { listTradePurchases } from '@/features/purchase/api'
import { classifyUnit } from '@/features/purchase/domain/purchaseDraft'
import { landingGross, purchaseRateSuffix } from '@/features/purchase/domain/detailDisplay'
import { parseTradePurchase, type TradePurchase, type TradePurchaseLine } from '@/features/purchase/domain/tradePurchase'

export const LEDGER_TRADE_FETCH_CHUNK = 24
export const LEDGER_TRADE_VISIBLE_STEP = 8
export const LEDGER_SEARCH_DEBOUNCE_MS = 300

export interface LedgerLineRow {
  stableKey: string
  purchaseId: string
  humanId: string | null
  purchaseDate: Date
  supplierName: string
  itemName: string
  qty: number
  unit: string
  kg: number
  rateInr: number
  amountInr: number
  purchaseRateDim: string
}

export function ledgerStableRowKey(p: TradePurchase, l: TradePurchaseLine): string {
  if (l.id) return `${p.id}|${l.id}`
  return `${p.id}|f_${p.purchaseDate.toISOString()}|${p.humanId ?? ''}|${l.itemName}|${l.qty}|${l.unit}`
}

/** ledgerTradeLineWeightKg: box/tin are count-only; classifier first, then linePhysicalWeightKg fallback. */
export function ledgerTradeLineWeightKg(l: TradePurchaseLine): number {
  if (l.qty <= 0) return 0
  const ul = l.unit.trim().toLowerCase()
  if (ul === 'box' || ul === 'tin') return 0
  const c = classifyUnit(l.itemName, l.unit, l.defaultPurchaseUnit ?? l.defaultUnit, l.defaultKgPerBag)
  let kg: number
  if (c.type === 'weightBag') kg = l.kgPerUnit && l.kgPerUnit > 0 ? l.qty * l.kgPerUnit : 0
  else kg = l.qty // singlePack: kgFromName only kept for box/tin, which returned above
  if (l.kgPerUnit && l.kgPerUnit > 1e-9 && (ul === 'bag' || ul === 'box' || ul === 'tin') && Math.abs(kg - l.qty) < 1e-6) kg = 0
  if (kg <= 0) {
    const u = ul === 'sack' ? 'bag' : ul
    if (u === 'kg') kg = l.qty
    else if (u === 'bag' && l.kgPerUnit && l.kgPerUnit > 0) kg = l.qty * l.kgPerUnit
  }
  return kg
}

/** ledgerLineDisplayRate: landed gross / qty, or / (qty × kg_per_unit) when weight-priced. */
export function ledgerLineDisplayRate(l: TradePurchaseLine, gross: number): number {
  if (l.qty <= 0 || gross <= 0) return 0
  const weightPriced = (l.kgPerUnit ?? 0) > 0 && (l.landingCostPerKg ?? 0) > 0
  if (weightPriced) {
    const denom = l.qty * l.kgPerUnit!
    return denom > 0 ? gross / denom : 0
  }
  return gross / l.qty
}

export function ledgerRowFromLine(p: TradePurchase, l: TradePurchaseLine): LedgerLineRow {
  const amount = landingGross(l)
  const rate = ledgerLineDisplayRate(l, amount)
  return {
    stableKey: ledgerStableRowKey(p, l), purchaseId: p.id, humanId: p.humanId, purchaseDate: p.purchaseDate,
    supplierName: (p.supplierName ?? '').trim(), itemName: l.itemName.trim(), qty: l.qty, unit: l.unit.trim(),
    kg: ledgerTradeLineWeightKg(l), rateInr: rate, amountInr: amount, purchaseRateDim: rate > 1e-9 ? purchaseRateSuffix(l) : '',
  }
}

const byDateDesc = (a: LedgerLineRow, b: LedgerLineRow) => b.purchaseDate.getTime() - a.purchaseDate.getTime() || (a.stableKey < b.stableKey ? -1 : a.stableKey > b.stableKey ? 1 : 0)

/** ledgerFlattenPurchasesIntoRows (catalogItem kind) + ledgerAppendFlattenedDedup. */
export function flattenForItem(catalogItemId: string, incoming: TradePurchase[], base: LedgerLineRow[] = []): LedgerLineRow[] {
  const seen = new Set(base.map((r) => r.stableKey))
  const out = [...base]
  const cid = catalogItemId.trim()
  for (const p of incoming) {
    for (const l of p.lines) {
      const lc = (l.catalogItemId ?? '').trim()
      if (!lc || lc !== cid) continue
      const key = ledgerStableRowKey(p, l)
      if (seen.has(key)) continue
      seen.add(key)
      out.push(ledgerRowFromLine(p, l))
    }
  }
  return out.sort(byDateDesc)
}

export function rowMatchesSearch(r: LedgerLineRow, queryRaw: string): boolean {
  const q = queryRaw.trim().toLowerCase()
  if (!q) return true
  return r.itemName.toLowerCase().includes(q) || r.supplierName.toLowerCase().includes(q) || (r.humanId ?? '').toLowerCase().includes(q) || r.purchaseId.toLowerCase().includes(q)
}
export const filteredRows = (rows: LedgerLineRow[], q: string) => (q.trim() ? rows.filter((r) => rowMatchesSearch(r, q)) : rows)

/** One API chunk: returns merged rows + paging state (the notifier's _fetchChunk). */
export async function fetchLedgerChunk(bid: string, catalogItemId: string, offset: number, base: LedgerLineRow[], signal?: AbortSignal) {
  const raw = await listTradePurchases(bid, { limit: LEDGER_TRADE_FETCH_CHUNK, offset, status: 'all', catalogItemId, includeLines: true, signal })
  const purchases: TradePurchase[] = []
  for (const e of raw) { try { purchases.push(parseTradePurchase(e)) } catch { /* skip malformed */ } }
  return { rows: flattenForItem(catalogItemId, purchases, base), nextOffset: offset + raw.length, exhausted: raw.length < LEDGER_TRADE_FETCH_CHUNK }
}
