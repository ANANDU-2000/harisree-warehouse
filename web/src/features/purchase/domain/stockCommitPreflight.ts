/** Port of core/purchase/purchase_stock_commit_preflight.dart (mirrors backend commit-stock unit rules). */
import type { TradePurchase, TradePurchaseLine } from './tradePurchase'

type Row = Record<string, unknown>
export type CommitIssueKind = 'missingCatalogLink' | 'needsUnitSetup'
export interface CommitIssue {
  kind: CommitIssueKind
  lineId: string
  itemName: string
  catalogItemId: string | null
  qty: number
  lineUnit: string
  stockUnit: string | null
}

const fmtQty = (n: number) => (Math.abs(n - Math.round(n)) < 1e-6 ? String(Math.round(n)) : n.toFixed(3).replace(/\.?0+$/, ''))
const toNum = (raw: unknown): number | null => {
  if (raw === null || raw === undefined || raw === '') return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}
const asObj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {})
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v))

export const issueHeadline = (i: CommitIssue) => (i.kind === 'missingCatalogLink' ? 'Link to a catalog item' : 'Set catalog stock unit / weight')
export function issueDetail(i: CommitIssue): string {
  const lu = i.lineUnit.trim() || 'unit'
  const su = (i.stockUnit ?? '').trim()
  const head = `${i.itemName} · ${fmtQty(i.qty)} ${lu}`
  if (i.kind === 'missingCatalogLink') return `${head} — pick a catalog item on the purchase line.`
  if (!su) return `${head} — stock unit is not configured on the catalog item.`
  if (deriveTradeUnitType(i.lineUnit) === 'box' && i.stockUnit === 'piece') return `${head} — set catalog stock unit to box for this item.`
  return `${head} — catalog stock is tracked in ${su}; add kg-per-bag/box weight or change the line unit to match.`
}

export function deriveTradeUnitType(unit: string | null | undefined): string {
  const u = (unit ?? '').trim().toUpperCase()
  if (!u) return 'other'
  if (u === 'BG' || u === 'BGS' || u.includes('SACK') || u.includes('BAG')) return 'bag'
  if (u.includes('BOX')) return 'box'
  if (u.includes('TIN')) return 'tin'
  if (['LTR', 'LITRE', 'LITER', 'LITRES', 'LITERS'].includes(u) || u.includes('LITRE') || u.includes('LITER')) return 'litre'
  if (['PCS', 'PC', 'PIECE', 'PIECES'].includes(u)) return 'pcs'
  if (u.includes('KG') || u.includes('KILO')) return 'kg'
  return 'other'
}

export function parseKgPerBagFromName(name: string | null | undefined): number | null {
  if (!name?.trim()) return null
  const m = /(\d+(?:\.\d+)?)\s*KG\b/i.exec(name)
  const v = m ? Number(m[1]) : NaN
  return Number.isFinite(v) && v > 0 && v <= 200 ? v : null
}

const BOX_WORD = /\bBOX\b/
export function catalogStockUnit(row: Row | null | undefined, line: TradePurchaseLine): string {
  if (!row) return ''
  const du = (s(row.default_unit) || 'piece').trim().toLowerCase()
  const ur = asObj(row.unit_resolution)
  const pt = s(ur.package_type ?? row.package_type).trim().toUpperCase()
  if (du === 'box' || du === 'tin' || du === 'bag' || du === 'kg') return du
  if (pt === 'LOOSE' || pt === 'LOOSE_KG') return 'kg'
  const name = (s(row.name) || line.itemName).trim().toUpperCase()
  if (name.includes(' BOX') || name.endsWith(' BOX') || BOX_WORD.test(name) || pt === 'BOX') return 'box'
  if (
    pt === 'RETAIL_PACKET' || pt === 'PACKET' || pt === 'PKT' ||
    (du === 'piece' && (toNum(row.default_kg_per_bag) !== null || toNum(ur.kg_per_bag) !== null ||
      (toNum(ur.package_size) !== null && s(ur.package_measurement).toUpperCase() === 'KG')))
  ) return 'piece'
  if (pt === 'SACK' || pt === 'WHOLESALE_BAG' || pt === 'BAG') return 'bag'
  if (pt === 'TIN') return 'tin'
  const fromUr = s(ur.stock_unit).trim()
  if (fromUr) return fromUr.toLowerCase()
  const top = s(row.stock_unit).trim()
  if (top) return top.toLowerCase()
  return du || 'piece'
}

export function catalogKgPerBag(row: Row | null | undefined, line: TradePurchaseLine, stockUnit: string): number | null {
  const ur = asObj(row?.unit_resolution)
  const cands: unknown[] = [line.kgPerUnit, ur.kg_per_bag, ur.conversion_factor, row?.default_kg_per_bag, row?.conversion_factor]
  if (s(ur.package_measurement).toUpperCase() === 'KG') cands.push(ur.package_size)
  cands.push(line.defaultKgPerBag)
  for (const v of cands) { const n = toNum(v); if (n !== null && n > 0) return n }
  return deriveTradeUnitType(stockUnit) === 'bag' ? parseKgPerBagFromName(line.itemName) : null
}

function lineKgQty(line: TradePurchaseLine, row: Row | null | undefined, stockUnit: string): number {
  if (line.totalWeight && line.totalWeight > 0) return line.totalWeight
  const qty = line.receivedQty ?? line.qty
  if (qty <= 0) return 0
  const lt = deriveTradeUnitType(line.unit)
  if (lt === 'kg') return qty
  if (lt === 'bag') { const k = catalogKgPerBag(row, line, stockUnit); if (k && k > 0) return qty * k }
  return 0
}

const PIECE_UNITS = ['', 'piece', 'pieces', 'pcs', 'pkt', 'packet']
export function estimateLineQtyInStockUnit(line: TradePurchaseLine, row: Row | null | undefined): number {
  if (line.qtyInStockUnit && line.qtyInStockUnit > 0) return line.qtyInStockUnit
  const raw = line.receivedQty ?? line.qty
  if (raw <= 0) return 0
  const stockUnit = catalogStockUnit(row, line)
  const st = deriveTradeUnitType(stockUnit)
  const lt = deriveTradeUnitType(line.unit)
  if (lt === st) return raw
  if (st === 'bag') {
    if (lt === 'kg') {
      const kg = lineKgQty(line, row, stockUnit), k = catalogKgPerBag(row, line, stockUnit)
      return k && k > 0 && kg > 0 ? kg / k : 0
    }
  }
  if (st === 'pcs' || st === 'other') {
    const lu = line.unit.trim().toLowerCase()
    if ((lt === 'pcs' || lt === 'other') && PIECE_UNITS.includes(lu)) return raw
    if (lt === 'kg') {
      const kg = lineKgQty(line, row, stockUnit), w = catalogKgPerBag(row, line, stockUnit)
      return w && w > 0 && kg > 0 ? kg / w : 0
    }
    if (lt === 'bag') return 0
  }
  if (st === 'kg' && lt === 'bag') { const k = catalogKgPerBag(row, line, stockUnit); return k && k > 0 ? raw * k : 0 }
  if ((st === 'pcs' || st === 'other') && (lt === 'pcs' || lt === 'other')) return raw
  if (lt === 'box' && (st === 'pcs' || st === 'other')) {
    const name = line.itemName.toUpperCase()
    const pt = s(row?.package_type).trim().toUpperCase()
    if (name.includes(' BOX') || name.endsWith(' BOX') || pt === 'BOX') return raw
  }
  const lu = line.unit.trim().toLowerCase()
  return stockUnit && lu && stockUnit === lu ? raw : 0
}

export function estimateLineQtyForStockCommit(line: TradePurchaseLine, row: Row | null | undefined): number {
  const recv = line.receivedQty
  if (recv === null) return estimateLineQtyInStockUnit(line, row)
  if (recv <= 0) return 0
  if (line.qtyInStockUnit && line.qty > 0 && line.qtyInStockUnit > 0) return (line.qtyInStockUnit * recv) / line.qty
  // Dart proxy line keeps only these fields (qtyInStockUnit / receivedQty dropped).
  const proxy: TradePurchaseLine = { ...line, qty: recv, receivedQty: null, qtyInStockUnit: null }
  return estimateLineQtyInStockUnit(proxy, row)
}

export function suggestCatalogUnitForIssue(issue: CommitIssue, row: Row | null | undefined): string {
  const lt = deriveTradeUnitType(issue.lineUnit)
  if (lt === 'box' || lt === 'bag' || lt === 'tin' || lt === 'kg') return lt
  const du = s(row?.default_unit).trim().toLowerCase()
  if (['box', 'bag', 'tin', 'kg'].includes(du)) return du
  const name = (s(row?.name) || issue.itemName).trim().toUpperCase()
  if (name.includes(' BOX') || name.endsWith(' BOX') || BOX_WORD.test(name)) return 'box'
  if (parseKgPerBagFromName(issue.itemName) !== null) return 'bag'
  const su = (issue.stockUnit ?? '').trim().toLowerCase()
  if (['box', 'bag', 'tin', 'kg'].includes(su)) return su
  return 'piece'
}

const byIdMap = (rows: Row[]) => new Map(rows.filter((r) => s(r.id)).map((r) => [s(r.id), r]))

export function issuesFromUnitSetupItemNames(p: TradePurchase, names: unknown[], rows: Row[]): CommitIssue[] {
  const byId = byIdMap(rows)
  const wanted = new Set(names.map((x) => String(x).trim().toUpperCase()).filter(Boolean))
  if (!wanted.size) return []
  const out: CommitIssue[] = []
  for (const line of p.lines) {
    const raw = line.receivedQty ?? line.qty
    if (raw <= 0 || !wanted.has(line.itemName.trim().toUpperCase())) continue
    const cid = line.catalogItemId?.trim()
    const base = { lineId: line.id, itemName: line.itemName, qty: raw, lineUnit: line.unit }
    if (!cid) { out.push({ ...base, kind: 'missingCatalogLink', catalogItemId: null, stockUnit: null }); continue }
    const row = byId.get(cid)
    out.push({ ...base, kind: 'needsUnitSetup', catalogItemId: cid, stockUnit: row ? catalogStockUnit(row, line) : null })
  }
  return out
}

export function findPurchaseStockCommitIssues(p: TradePurchase, rows: Row[]): CommitIssue[] {
  const byId = byIdMap(rows)
  const out: CommitIssue[] = []
  for (const line of p.lines) {
    const raw = line.receivedQty ?? line.qty
    if (raw <= 0) continue
    const cid = line.catalogItemId?.trim()
    const base = { lineId: line.id, itemName: line.itemName, qty: raw, lineUnit: line.unit }
    if (!cid) { out.push({ ...base, kind: 'missingCatalogLink', catalogItemId: null, stockUnit: null }); continue }
    const row = byId.get(cid)
    if (!row) { out.push({ ...base, kind: 'needsUnitSetup', catalogItemId: cid, stockUnit: null }); continue }
    if (estimateLineQtyForStockCommit(line, row) <= 0)
      out.push({ ...base, kind: 'needsUnitSetup', catalogItemId: cid, stockUnit: catalogStockUnit(row, line) })
  }
  return out
}
