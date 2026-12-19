/** Deep links into the purchase wizard with catalog items already chosen (Dart: /purchase/new?itemId= | catalogItemId=). */
import type { LineDraft } from './domain/purchaseDraft'

type Row = Record<string, unknown>
const s = (v: unknown) => (v == null ? '' : String(v).trim())
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }

/** `/purchase/new?items=a,b&qty=5` — qty only applies when a single item is given. */
export function purchaseLink(ids: string[], opts: { qty?: number } = {}): string {
  const clean = [...new Set(ids.map((i) => i.trim()).filter(Boolean))]
  if (!clean.length) return '/purchase/new'
  const q = new URLSearchParams({ items: clean.join(',') })
  if (clean.length === 1 && opts.qty && opts.qty > 0) q.set('qty', String(opts.qty))
  return `/purchase/new?${q}`
}

/** Item ids requested by the URL (`items`, `itemId`, `catalogItemId`). */
export function prefillIdsFromParams(p: URLSearchParams): string[] {
  const raw = [p.get('items'), p.get('itemId'), p.get('catalogItemId')].filter(Boolean).join(',')
  return [...new Set(raw.split(',').map((x) => x.trim()).filter(Boolean))]
}

/** Port of _openCatalogLinePrefillIfNeeded: first line values from the catalog row. */
export function lineFromCatalog(row: Row, qty = 1): LineDraft {
  const unit = (s(row.default_purchase_unit) || s(row.default_unit) || 'kg').toLowerCase()
  const kpb = n(row.default_kg_per_bag)
  let land = n(row.default_landing_cost)
  if (land <= 0) land = n(row.last_purchase_price)
  const tax = n(row.tax_percent)
  const line: LineDraft = { catalogItemId: s(row.id), itemName: s(row.name), qty: qty > 0 ? qty : 1, unit, landingCost: land }
  if (tax > 0) line.taxPercent = tax
  if (unit === 'bag' && kpb > 0) { line.kgPerUnit = kpb; if (land > 0) line.landingCostPerKg = land / kpb }
  return line
}

export interface PrefillPlan { supplierId: string | null; brokerId: string | null; lines: LineDraft[] }
/** Supplier/broker come from the first item that has one (defaults first, then last trade). */
export function planPrefill(catalog: Row[], ids: string[], qty?: number): PrefillPlan {
  const rows = ids.map((id) => catalog.find((r) => s(r.id) === id)).filter((r): r is Row => !!r)
  const first = (pick: (r: Row) => string) => { for (const r of rows) { const v = pick(r); if (v) return v } return null }
  const arr = (v: unknown) => (Array.isArray(v) ? v.map(s).filter(Boolean) : [])
  return {
    supplierId: first((r) => arr(r.default_supplier_ids)[0] ?? s(r.last_supplier_id)),
    brokerId: first((r) => arr(r.default_broker_ids)[0] ?? s(r.last_broker_id)),
    lines: rows.map((r) => lineFromCatalog(r, rows.length === 1 ? qty : 1)),
  }
}
