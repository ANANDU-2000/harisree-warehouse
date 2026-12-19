/** Ports of core/services/supplier_statement_pdf.dart and broker_statement_pdf.dart (A4, drawn with jsPDF). Money comes from the server fields on each bill. */
import { jsPDF } from 'jspdf'
import type { BusinessBrief } from '@/api/types'
import { buildAgg, lineWeightKg } from '@/features/purchase/domain/detailDisplay'
import type { TradePurchase } from '@/features/purchase/domain/tradePurchase'
import { PDF_EMPTY, rsPdf, safePdfText } from '@/features/purchase/pdf/purchasePdf'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const df = (d: Date) => `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
const qtyText = (n: number) => (n % 1 === 0 ? String(n) : n.toFixed(1))
const slug = (raw: string, fallback: string) => raw.trim().replace(/[^A-Za-z0-9_-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || fallback
const ymd = (d: Date) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`

export function statementRange(purchases: TradePurchase[]): { from: Date; to: Date } {
  const ts = purchases.map((p) => p.purchaseDate.getTime())
  const now = new Date()
  return { from: new Date(ts.length ? Math.min(...ts) : now.getTime()), to: new Date(ts.length ? Math.max(...ts) : now.getTime()) }
}

interface Col { head: string; w: number; right?: boolean }
type Cell = string | { t: string; bold?: boolean }

function drawStatement(opts: { biz: BusinessBrief | null; heading: string; partyLines: string[]; period: string; cols: Col[]; rows: Cell[][]; summary: string }): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const M = 12, W = 210 - 2 * M, BOTTOM = 297 - 14
  const total = opts.cols.reduce((a, c) => a + c.w, 0)
  const widths = opts.cols.map((c) => (c.w / total) * W)
  const bizName = safePdfText(opts.biz?.branding_title?.trim() || opts.biz?.name || 'Business')
  let y = M
  const font = (size: number, bold = false) => { doc.setFontSize(size); doc.setFont('helvetica', bold ? 'bold' : 'normal') }
  const header = () => {
    y = M
    font(14, true); doc.setTextColor(15, 23, 42); doc.text(bizName, M, y, { baseline: 'top' }); y += 6
    font(10, true); doc.setTextColor(23, 168, 167); doc.text(opts.heading, M, y, { baseline: 'top' }); y += 5.5
    doc.setTextColor(0, 0, 0)
    for (const [i, l] of opts.partyLines.entries()) { font(i === 0 ? 10 : 9, i === 0); doc.text(safePdfText(l), M, y, { baseline: 'top' }); y += 4.5 }
    font(9); doc.text(safePdfText(opts.period), M, y, { baseline: 'top' }); y += 5
    doc.setDrawColor(160, 170, 180); doc.setLineWidth(0.2); doc.line(M, y, M + W, y); y += 2
  }
  const row = (cells: Cell[], head = false) => {
    font(8, head)
    const wrapped = cells.map((c, i) => doc.splitTextToSize(safePdfText(typeof c === 'string' ? c : c.t) || ' ', widths[i]! - 2) as string[])
    const h = Math.max(...wrapped.map((l) => l.length)) * 3.6 + 2
    if (y + h > BOTTOM) { doc.addPage(); header() }
    if (head) { doc.setFillColor(229, 231, 235); doc.rect(M, y, W, h, 'F') }
    let x = M
    wrapped.forEach((lines, i) => {
      const c = cells[i]!; font(8, head || (typeof c !== 'string' && !!c.bold))
      const right = opts.cols[i]!.right
      doc.text(lines, right ? x + widths[i]! - 1 : x + 1, y + 1, { align: right ? 'right' : 'left', baseline: 'top' })
      x += widths[i]!
    })
    doc.setDrawColor(200, 205, 212); doc.line(M, y + h, M + W, y + h)
    y += h
  }
  header()
  row(opts.cols.map((c) => c.head), true)
  for (const r of opts.rows) row(r)
  y += 4
  if (y + 12 > BOTTOM) { doc.addPage(); header() }
  font(10, true); doc.text(safePdfText(opts.summary), M, y, { baseline: 'top' }); y += 6
  font(8); doc.setTextColor(100, 116, 139); doc.text('This is a computer-generated statement.', M, y, { baseline: 'top' })
  const n = doc.getNumberOfPages()
  for (let i = 1; i <= n; i++) { doc.setPage(i); font(8); doc.setTextColor(100, 116, 139); doc.text(`Page ${i} of ${n} | Generated ${df(new Date())}`, M, 297 - 8) }
  return doc
}

export interface PartyInfo { name: string; phone?: string; address?: string; gst?: string }

export function buildSupplierStatementPdf(biz: BusinessBrief | null, party: PartyInfo, purchases: TradePurchase[], from: Date, to: Date): { doc: jsPDF; filename: string } {
  const total = purchases.reduce((a, p) => a + p.totalAmount, 0)
  const outstanding = purchases.reduce((a, p) => a + p.remaining, 0)
  const rows: Cell[][] = purchases.flatMap((p) => p.lines.map((l, i) => [i === 0 ? df(p.purchaseDate) : '', i === 0 ? p.humanId : '', { t: l.itemName, bold: true }, `${qtyText(l.qty)} ${l.unit}`.trim(), i === 0 ? rsPdf(p.totalAmount) : '']))
  const doc = drawStatement({
    biz, heading: 'SUPPLIER ACCOUNT STATEMENT',
    partyLines: [`Supplier: ${party.name}`, ...(party.address ? [`Address: ${party.address}`] : []), ...(party.phone ? [`Phone: ${party.phone}`] : []), ...(party.gst ? [`GSTIN: ${party.gst}`] : [])],
    period: `Period: ${df(from)} to ${df(to)}`,
    cols: [{ head: 'Date', w: 1.4 }, { head: 'Invoice', w: 1.2 }, { head: 'Items', w: 2 }, { head: 'Qty', w: 0.9, right: true }, { head: 'Bill', w: 1, right: true }], rows,
    summary: `${purchases.length} bill(s) | Total ${rsPdf(total)} | Outstanding ${rsPdf(outstanding)}`,
  })
  return { doc, filename: `harisree_statement_${slug(party.name, 'supplier')}_${MONTHS[to.getMonth()]}${to.getFullYear()}.pdf` }
}

export function buildBrokerStatementPdf(biz: BusinessBrief | null, party: PartyInfo, purchases: TradePurchase[], from: Date, to: Date): { doc: jsPDF; filename: string } {
  let commission = 0, kg = 0, bags = 0, boxes = 0, tins = 0
  const rows: Cell[][] = []
  for (const p of purchases) {
    const comm = buildAgg(p).commission
    commission += comm
    p.lines.forEach((l, i) => {
      const w = lineWeightKg(l); kg += w
      const u = l.unit.trim().toLowerCase()
      if (u === 'bag' || u === 'sack') bags += l.qty; else if (u === 'box') boxes += l.qty; else if (u === 'tin') tins += l.qty
      rows.push([i === 0 ? df(p.purchaseDate) : '', i === 0 ? p.humanId : '', i === 0 ? (p.supplierName ?? '') : '', { t: l.itemName, bold: true }, l.unit, `${qtyText(l.qty)} ${l.unit}`.trim(), w > 1e-6 ? w.toFixed(0) : PDF_EMPTY, i === 0 ? rsPdf(comm) : ''])
    })
  }
  const parts = [kg > 1e-6 && `${kg.toFixed(0)} kg`, bags > 1e-6 && `${qtyText(bags)} bags`, boxes > 1e-6 && `${qtyText(boxes)} boxes`, tins > 1e-6 && `${qtyText(tins)} tins`].filter(Boolean).join(' | ')
  const doc = drawStatement({
    biz, heading: 'BROKER COMMISSION STATEMENT',
    partyLines: [`Broker: ${party.name}`, ...(party.phone ? [`Phone: ${party.phone}`] : [])],
    period: `Period: ${df(from)} to ${df(to)}`,
    cols: [{ head: 'Date', w: 1.1 }, { head: 'Bill', w: 1 }, { head: 'Supplier', w: 1.3 }, { head: 'Items', w: 1.8 }, { head: 'Unit', w: 0.6 }, { head: 'Qty', w: 0.9, right: true }, { head: 'Kg', w: 0.7, right: true }, { head: 'Comm. Rs.', w: 1.1, right: true }], rows,
    summary: `${purchases.length} bill(s) | ${parts ? `${parts} | ` : ''}Commission ${rsPdf(commission)}`,
  })
  return { doc, filename: `harisree_broker_${slug(party.name, 'broker')}_${ymd(from)}_${ymd(to)}.pdf` }
}
