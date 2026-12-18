/** Data + labels for home_breakdown_list_page.dart. Rows come from the same home-overview payload (home_shell + categories). */
import { homeFmtQty as fq, packWord } from './homeData'

type Obj = Record<string, unknown>
const num = (v: unknown): number => { const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN; return Number.isFinite(n) ? n : 0 }
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x): x is Obj => !!x && typeof x === 'object') : [])

export type BreakdownTab = 'category' | 'subcategory' | 'supplier' | 'items'
export const BREAKDOWN_LABEL: Record<BreakdownTab, string> = { category: 'Category', subcategory: 'Subcategory', supplier: 'Supplier', items: 'Items' }
/** homeBreakdownTabFromQuery (unknown → category). */
export const breakdownTabFromQuery = (raw: string | null): BreakdownTab =>
  raw === 'subcategory' || raw === 'supplier' || raw === 'items' || raw === 'category' ? raw : 'category'

/** homePackQtyWithDbUnit */
export function packQtyWithDbUnit(qty: number, rawUnit: string | null | undefined): string {
  const u = (rawUnit ?? '').trim()
  if (!u || u === '—') return `${fq(qty)} QTY`
  const up = u.toUpperCase()
  if (up === 'KG' || up === 'KGS') return `${fq(qty)} KG`
  for (const k of ['BOX', 'BAG', 'TIN']) if (up === k || up.includes(k)) return `${fq(qty)} ${packWord(k, qty)}`
  if (up.includes('PIECE')) return `${fq(qty)} ${qty === 1 ? 'PIECE' : 'PIECES'}`
  return `${fq(qty)} ${packWord(up, qty)}`
}

/** inferBagCountForKgOnlyDisplay (display only). */
export function inferBagCount(itemName: string, totalKg: number, totalBags: number): number | null {
  if (totalBags > 1e-9 || totalKg <= 1e-9) return null
  const m = /(\d+(?:\.\d+)?)\s*KG\b/i.exec(itemName.trim())
  const kpb = m ? Number(m[1]) : NaN
  if (!Number.isFinite(kpb) || kpb <= 1e-9) return null
  const bags = Math.round(totalKg / kpb)
  if (bags < 1 || bags > 1_000_000) return null
  return Math.abs(totalKg - bags * kpb) > totalKg * 0.15 + 1 ? null : bags
}

/** _itemUpperQtyLine */
export function itemQtyLine(m: Obj, itemTitle?: string): string {
  const tb = num(m.total_bags), txb = num(m.total_boxes), ttn = num(m.total_tins), tkg = num(m.total_kg)
  const parts: string[] = []
  if (tb > 0) parts.push(`${fq(tb)} ${packWord('BAG', tb)}`)
  else if (itemTitle?.trim()) { const ib = inferBagCount(itemTitle, tkg, tb); if (ib != null) parts.push(`${fq(ib)} ${packWord('BAG', ib)}`) }
  if (txb > 0) parts.push(`${fq(txb)} ${packWord('BOX', txb)}`)
  if (ttn > 0) parts.push(`${fq(ttn)} ${packWord('TIN', ttn)}`)
  if (tkg > 0) parts.push(`${fq(tkg)} KG`)
  if (parts.length) return parts.join(' • ')
  return packQtyWithDbUnit(num(m.total_qty), m.unit == null ? null : String(m.unit))
}

/** _dashboardUnitsLineFromTotals */
export function totalsLine(t: { bags: number; boxes: number; tins: number; kg: number }): string {
  const p: string[] = []
  if (t.bags > 0) p.push(`${fq(t.bags)} ${packWord('BAG', t.bags)}`)
  if (t.boxes > 0) p.push(`${fq(t.boxes)} ${packWord('BOX', t.boxes)}`)
  if (t.tins > 0) p.push(`${fq(t.tins)} ${packWord('TIN', t.tins)}`)
  if (t.kg > 0) p.push(`${fq(t.kg)} KG`)
  return p.length ? p.join(' • ') : '0 KG'
}

export interface BreakdownRow { key: string; title: string; amount: number; qtyLine: string; tail: string; target: string | null }

/** _categoryQtyLabel — compact payload sends category items as [], so the unit fallback is usually QTY. */
function categoryQty(c: Obj): string {
  const u = (c.units && typeof c.units === 'object' ? c.units : {}) as Obj
  const bags = num(u.bags), boxes = num(u.boxes), tins = num(u.tins)
  const p: string[] = []
  if (bags > 0) p.push(`${fq(bags)} ${packWord('BAG', bags)}`)
  if (boxes > 0) p.push(`${fq(boxes)} ${packWord('BOX', boxes)}`)
  if (tins > 0) p.push(`${fq(tins)} ${packWord('TIN', tins)}`)
  if (p.length) return p.join(' • ')
  const first = list(c.items)[0]
  const unit = first ? String(first.unit ?? '').trim() : ''
  if (unit && unit !== '—') return packQtyWithDbUnit(num(c.total_qty), unit)
  return `${fq(num(c.total_qty))} QTY`
}

const byAmountDesc = (a: Obj, b: Obj) => num(b.total_purchase) - num(a.total_purchase)
const matches = (title: string, qty: string, q: string) => { const s = q.trim().toLowerCase(); return !s || title.toLowerCase().includes(s) || qty.toLowerCase().includes(s) }
const dash = (s: unknown) => { const t = s == null ? '' : String(s).trim(); return t && t !== '—' ? t : '' }

export interface BreakdownData {
  rows: BreakdownRow[]
  /** header units: summed shell items when non-zero (_unitsFromShellItems), else unit_totals. */
  totals: { bags: number; boxes: number; tins: number; kg: number }
  totalPurchase: number
}

export function buildBreakdown(snap: Obj, tab: BreakdownTab, query: string): BreakdownData {
  const shell = (snap.home_shell && typeof snap.home_shell === 'object' ? snap.home_shell : {}) as Obj
  const ut = (snap.unit_totals && typeof snap.unit_totals === 'object' ? snap.unit_totals : {}) as Obj
  const summary = (snap.summary && typeof snap.summary === 'object' ? snap.summary : {}) as Obj
  let totals = { bags: num(ut.total_bags), boxes: num(ut.total_boxes), tins: num(ut.total_tins), kg: num(ut.total_kg) }
  const items = list(shell.items)
  if (tab !== 'category' && items.length) {
    type T = { bags: number; boxes: number; tins: number; kg: number }
    const s = items.reduce<T>((a, m) => ({ bags: a.bags + num(m.total_bags), boxes: a.boxes + num(m.total_boxes), tins: a.tins + num(m.total_tins), kg: a.kg + num(m.total_kg) }), { bags: 0, boxes: 0, tins: 0, kg: 0 })
    if (Math.abs(s.bags) + Math.abs(s.boxes) + Math.abs(s.tins) + Math.abs(s.kg) >= 1e-9) totals = s
  }
  let rows: BreakdownRow[]
  if (tab === 'category') {
    rows = list(snap.categories).filter((c) => num(c.total_purchase) > 0).sort(byAmountDesc).map((c, i) => {
      const id = String(c.category_id ?? '_uncat')
      return {
        key: `${id}-${i}`, title: String(c.category_name ?? 'Uncategorised'), amount: num(c.total_purchase), qtyLine: categoryQty(c),
        tail: [dash(c.subtitle_supplier), dash(c.subtitle_broker)].filter(Boolean).join(' · '),
        target: id === '_uncat' ? '/catalog' : `/catalog/category/${id}`,
      }
    })
  } else if (tab === 'subcategory') {
    rows = list(shell.subcategories).sort(byAmountDesc).map((r, i) => {
      const typ = String(r.type_name ?? '').trim()
      const tid = String(r.type_id ?? r.typeId ?? '').trim(), cid = String(r.category_id ?? r.categoryId ?? '').trim()
      return {
        key: `t${i}`, title: typ || String(r.category_name ?? '—'), amount: num(r.total_purchase), qtyLine: itemQtyLine(r), tail: '',
        target: tid && cid ? `/catalog/category/${cid}/type/${tid}` : cid ? `/catalog/category/${cid}` : '/catalog',
      }
    }).filter((r) => matches(r.title, r.qtyLine, query))
  } else if (tab === 'supplier') {
    rows = list(shell.suppliers).sort(byAmountDesc).map((r, i) => {
      const sid = String(r.supplier_id ?? '')
      return { key: sid || `s${i}`, title: String(r.supplier_name ?? '—'), amount: num(r.total_purchase), qtyLine: itemQtyLine(r), tail: '', target: sid ? `/supplier/${sid}` : null }
    }).filter((r) => matches(r.title, r.qtyLine, query))
  } else {
    rows = [...items].sort(byAmountDesc).map((r, i) => {
      const name = String(r.item_name ?? '—')
      // openTradeItemFromReportRow: catalog ledger when the id is known, else item analytics by name.
      const cid = String(r.catalog_item_id ?? '').trim() || String(items.find((x) => String(x.item_name ?? '').trim().toLowerCase() === name.trim().toLowerCase() && x.catalog_item_id)?.catalog_item_id ?? '')
      return {
        key: `i${i}`, title: name, amount: num(r.total_purchase), qtyLine: itemQtyLine(r, name), tail: '',
        target: !name.trim() ? null : cid ? `/catalog/item/${cid}/ledger` : `/item-analytics/${encodeURIComponent(name)}`,
      }
    }).filter((r) => matches(r.title, r.qtyLine, query))
  }
  return { rows, totals, totalPurchase: num(summary.total_purchase) }
}
