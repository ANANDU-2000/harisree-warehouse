/** Logic port of trade_ledger_page.dart (catalogItem kind), catalog_item_timeline_page.dart and item_statement_pdf.dart. */
import { jsPDF } from 'jspdf'
import { effectiveLineProfit, lineInclusive } from '@/features/purchase/domain/detailDisplay'
import { downloadBlob, safePdfText } from '@/features/purchase/pdf/purchasePdf'
import type { TradePurchase, TradePurchaseLine } from '@/features/purchase/domain/tradePurchase'
import type { Obj } from '@/features/stock/stockList'
import { formatStockQtyForUnit, formatStockQtyNumber } from '@/features/stock/stockList'
import type { LedgerLineRow } from './ledger'

export const LEDGER_DATE_CHIPS = ['This Month', '3 Months', '6 Months', 'All', 'Custom'] as const
export type LedgerDateChip = (typeof LEDGER_DATE_CHIPS)[number]

export const dOnly = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

/** _applyDateChip */
export function chipRange(label: LedgerDateChip, now = new Date()): { from: Date; to: Date } {
  const n = dOnly(now)
  switch (label) {
    case 'This Month': return { from: new Date(n.getFullYear(), n.getMonth(), 1), to: n }
    case '3 Months': return { from: addDays(n, -89), to: n }
    case '6 Months': return { from: addDays(n, -179), to: n }
    default: return { from: new Date(2020, 0, 1), to: n }
  }
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const dd = (d: Date) => `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]!.slice(0, 3)} ${d.getFullYear()}`

/** _inDateRange + _visibleRows */
export function visibleLedgerPurchases(rows: TradePurchase[], from: Date, to: Date, queryRaw: string): TradePurchase[] {
  const f = dOnly(from).getTime(), t = dOnly(to).getTime()
  const base = rows.filter((p) => { const d = dOnly(p.purchaseDate).getTime(); return d >= f && d <= t })
  const q = queryRaw.trim().toLowerCase()
  if (!q) return base
  return base.filter((p) => {
    if (p.humanId.toLowerCase().includes(q)) return true
    if ((p.invoiceNumber ?? '').toLowerCase().includes(q)) return true
    if (dd(p.purchaseDate).includes(q)) return true
    if (MONTHS[p.purchaseDate.getMonth()]!.includes(q)) return true
    if ((p.supplierName ?? '').toLowerCase().includes(q)) return true
    if (p.lines.some((l) => l.itemName.toLowerCase().includes(q))) return true
    return itemsSummary(p).toLowerCase().includes(q)
  })
}
const itemsSummary = (p: TradePurchase) => p.lines.map((l) => l.itemName).join(', ')

/** itemLineBelongsToCatalog */
export function itemLineBelongsToCatalog(l: TradePurchaseLine, catalogItemId: string, name?: string): boolean {
  const lid = (l.catalogItemId ?? '').trim()
  if (catalogItemId && lid === catalogItemId) return true
  const want = name?.trim()
  return !!want && lid === '' && l.itemName.trim().toLowerCase() === want.toLowerCase()
}

const bagFamily = (u: string) => { const x = u.trim().toLowerCase(); return x.includes('bag') || x.includes('sack') }
/** _addUnitQty */
function addUnitQty(l: TradePurchaseLine, u: Record<string, number>) {
  const up = l.unit.toUpperCase()
  if (bagFamily(l.unit)) u.bag = (u.bag ?? 0) + l.qty
  else if (up.includes('BOX')) u.box = (u.box ?? 0) + l.qty
  else if (up.includes('TIN')) u.tin = (u.tin ?? 0) + l.qty
  else if (up.includes('KG')) u.kg = (u.kg ?? 0) + l.qty
}
/** _profitForPurchase */
export function profitForPurchase(p: TradePurchase): number {
  if (p.totalLineProfit != null) return p.totalLineProfit
  return p.lines.reduce((s, l) => s + (effectiveLineProfit(l) ?? 0), 0)
}

export interface LedgerSummary { count: number; total: number; due: number; profit: number; unitsLine: string }
export function ledgerSummary(data: TradePurchase[], catalogItemId: string, name?: string): LedgerSummary {
  const units: Record<string, number> = {}
  for (const p of data) for (const l of p.lines) if (itemLineBelongsToCatalog(l, catalogItemId, name)) addUnitQty(l, units)
  const parts = [
    (units.bag ?? 0) > 0 ? `Bags ${formatStockQtyForUnit('bag', units.bag!)}` : '',
    (units.box ?? 0) > 0 ? `Box ${formatStockQtyForUnit('box', units.box!)}` : '',
    (units.tin ?? 0) > 0 ? `Tin ${formatStockQtyForUnit('tin', units.tin!)}` : '',
    (units.kg ?? 0) > 0 ? `KG ${formatStockQtyForUnit('kg', units.kg!)}` : '',
  ].filter(Boolean)
  return {
    count: data.length,
    total: data.reduce((s, p) => s + p.totalAmount, 0),
    due: data.reduce((s, p) => s + p.remaining, 0),
    profit: data.reduce((s, p) => s + profitForPurchase(p), 0),
    unitsLine: parts.join(' · '),
  }
}

/** lineKgEstimate (trade_purchase_ledger_cards.dart) */
export function lineKgEstimate(l: TradePurchaseLine): number {
  if (l.totalWeight != null && l.totalWeight > 0) return l.totalWeight
  const u = l.unit.trim().toLowerCase()
  if (['kg', 'kgs', 'kilogram', 'kilograms', 'quintal', 'qtl'].includes(u)) return l.qty
  return l.kgPerUnit != null && l.kgPerUnit > 0 ? l.qty * l.kgPerUnit : 0
}
/** reportLineAmountInr */
export const reportLineAmountInr = lineInclusive

/** buildItemStatementFilename */
export function itemStatementFilename(itemName: string, asOf: Date): string {
  const slug = itemName.trim().replace(/[^A-Za-z0-9_-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '')
  const mon = asOf.toLocaleString('en-US', { month: 'short' })
  return `${slug || 'Item'}_Statement_${String(asOf.getDate()).padStart(2, '0')}${mon}${asOf.getFullYear()}.pdf`
}

const money = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })
const rs = (n: number) => `Rs. ${money.format(n)}`
const pdate = (d: Date) => `${String(d.getDate()).padStart(2, '0')} ${d.toLocaleString('en-US', { month: 'short' })} ${d.getFullYear()}`

/** shareItemStatementPdf: A4 table Date | Invoice | Supplier | Line | Qty | Bill + totals line. */
export function buildItemStatementPdf(businessName: string, itemName: string, purchases: TradePurchase[], from: Date, to: Date): Blob {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const M = 24
  const W = doc.internal.pageSize.getWidth() - M * 2
  const H = doc.internal.pageSize.getHeight()
  const flex = [1.2, 1.1, 1.4, 2, 0.8, 1]
  const sum = flex.reduce((a, b) => a + b, 0)
  const widths = flex.map((f) => (f / sum) * W)
  const rowH = 18
  let y = M
  const head = () => {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(15, 23, 42)
    doc.text(safePdfText(businessName), M, y + 14); y += 20
    doc.setTextColor(23, 168, 167); doc.text('ITEM PURCHASE STATEMENT', M, y + 14); y += 22
    doc.setTextColor(0); doc.setFont('helvetica', 'normal')
    doc.text(`Item: ${safePdfText(itemName)}`, M, y + 12); y += 20
    doc.text(safePdfText(`Period: ${pdate(from)} - ${pdate(to)}`), M, y + 12); y += 22
  }
  const row = (cells: string[], bold: boolean, right: boolean[]) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(10)
    doc.setDrawColor(189); doc.setLineWidth(0.3)
    if (bold) { doc.setFillColor(238, 238, 238); doc.rect(M, y, W, rowH, 'F') }
    let x = M
    cells.forEach((c, i) => {
      const w = widths[i]!
      doc.rect(x, y, w, rowH)
      const t = String(doc.splitTextToSize(safePdfText(c), w - 6)[0] ?? '')
      if (right[i]) doc.text(t, x + w - 3, y + rowH - 5, { align: 'right' }); else doc.text(t, x + 3, y + rowH - 5)
      x += w
    })
    y += rowH
  }
  const R = [false, false, false, false, true, true]
  const H6 = ['Date', 'Invoice', 'Supplier', 'Line', 'Qty', 'Bill']
  head(); row(H6, true, R)
  for (const p of purchases) {
    p.lines.forEach((l, i) => {
      if (y + rowH > H - M - 24) { doc.addPage(); y = M; head(); row(H6, true, R) }
      const q = Math.abs(l.qty % 1) < 1e-9 ? String(Math.trunc(l.qty)) : l.qty.toFixed(1)
      row([i === 0 ? pdate(p.purchaseDate) : '', i === 0 ? p.humanId : '', i === 0 ? (p.supplierName ?? '') : '', l.itemName, `${q} ${l.unit}`, i === 0 ? rs(p.totalAmount) : ''], false, R)
    })
  }
  y += 12
  const total = purchases.reduce((s, p) => s + p.totalAmount, 0)
  const out = purchases.reduce((s, p) => s + p.remaining, 0)
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12)
  doc.text(safePdfText(`${purchases.length} bill(s) | Total ${rs(total)} | Outstanding ${rs(out)}`), M, y + 10); y += 22
  doc.setFont('helvetica', 'normal'); doc.setTextColor(100)
  doc.text('This is a computer-generated statement.', M, y + 10)
  const pages = doc.getNumberOfPages()
  for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFontSize(9); doc.text(safePdfText(`Page ${i} of ${pages} | Generated ${pdate(new Date())}`), M, H - 12) }
  return doc.output('blob')
}
export const downloadItemStatement = (blob: Blob, filename: string) => downloadBlob(blob, filename)

/* ---------------- timeline ---------------- */
export interface TimelineEvent { at: Date; kind: 'purchase' | 'stock'; title: string; subtitle: string; negative: boolean }
const q1 = (n: number) => (Math.abs(n - Math.round(n)) < 0.001 ? String(Math.round(n)) : n.toFixed(1))

/** Builds events from purchase lines + stock audit rows, newest first (catalog_item_timeline_page.dart). */
export function buildTimelineEvents(lines: LedgerLineRow[], audits: Obj[]): TimelineEvent[] {
  const ev: TimelineEvent[] = lines.map((r) => ({
    at: r.purchaseDate, kind: 'purchase' as const, title: `Purchased ${formatStockQtyNumber(r.qty)} ${r.unit}`,
    subtitle: `${r.humanId ?? ''} · ${r.supplierName}`, negative: false,
  }))
  for (const a of audits) {
    const raw = String(a.created_at ?? a.updated_at ?? a.audited_at ?? '')
    const at = new Date(raw)
    if (!raw || Number.isNaN(at.getTime())) continue
    const diff = (Number(a.new_qty) || 0) - (Number(a.old_qty) || 0)
    const title = `Stock ${diff >= 0 ? '+' : ''}${q1(diff)}`
    ev.push({ at, kind: 'stock', title, subtitle: String(a.reason ?? a.adjustment_type ?? 'Stock update'), negative: title.includes('-') })
  }
  return ev.sort((a, b) => b.at.getTime() - a.at.getTime())
}
