/** Port of core/services/stock_list_pdf.dart (buildStockListPdf): A4 landscape stock statement. */
import { jsPDF } from 'jspdf'
import { safePdfText } from '@/features/purchase/pdf/purchasePdf'
import type { Obj } from './stockList'

function fmtQty(v: unknown): string {
  const x = Number(v)
  if (!Number.isFinite(x)) return '-'
  const r = Math.round(x)
  return Math.abs(x - r) < 0.001 ? String(r) : x.toFixed(1)
}
const pad = (v: number) => String(v).padStart(2, '0')
/** DateFormat('dd MMM yyyy, h:mm a'). */
function genStamp(d = new Date()) {
  const mon = d.toLocaleString('en-US', { month: 'short' })
  const h = d.getHours() % 12 || 12
  return `${pad(d.getDate())} ${mon} ${d.getFullYear()}, ${h}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}

export function buildStockListPdf(businessName: string, rows: Obj[], filterSummary: string | null): Blob {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' })
  const M = 24
  const W = doc.internal.pageSize.getWidth() - M * 2
  const H = doc.internal.pageSize.getHeight()
  const headers = ['Item', 'Code', 'Barcode', 'Stock', 'Unit', 'Status']
  const widths = [0.36, 0.14, 0.18, 0.1, 0.1, 0.12].map((f) => f * W)
  const fs = 11
  const rowH = 18
  let y = M

  const header = () => {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(16)
    doc.text(safePdfText(businessName), M, y + 14); y += 22
    doc.setFont('helvetica', 'normal'); doc.setFontSize(12)
    doc.text(safePdfText(`Stock statement | ${genStamp()}`), M, y + 10); y += 16
    if (filterSummary?.trim()) { doc.text(safePdfText(filterSummary), M, y + 10); y += 16 }
    y += 8
  }
  const row = (cells: string[], bold: boolean) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(fs)
    doc.setDrawColor(189); doc.setLineWidth(0.3)
    let x = M
    cells.forEach((c, i) => {
      const w = widths[i]!
      doc.rect(x, y, w, rowH)
      const clipped = doc.splitTextToSize(c, w - 6)[0] ?? ''
      doc.text(String(clipped), x + 3, y + rowH - 5)
      x += w
    })
    y += rowH
  }

  header()
  row(headers, true)
  for (const r of rows) {
    if (y + rowH > H - M) { doc.addPage(); y = M; header(); row(headers, true) }
    row([
      safePdfText(String(r.name ?? '')), safePdfText(String(r.item_code ?? '')), safePdfText(String(r.barcode ?? '')),
      fmtQty(r.in_hand ?? r.current_stock), safePdfText(String(r.stock_unit ?? r.unit ?? '')), safePdfText(String(r.stock_status ?? '')),
    ], false)
  }
  return doc.output('blob')
}
