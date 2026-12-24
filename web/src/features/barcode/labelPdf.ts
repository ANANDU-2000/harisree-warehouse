/** Label PDFs (barcode_pdf_service.dart): sizes small 30x10, medium 50x25, large 100x50 mm; Code128 / QR / both. */
import bwipjs from 'bwip-js'
import { jsPDF } from 'jspdf'

export type LabelSize = 'small' | 'medium' | 'large'
export type SymbolMode = 'code128' | 'qr' | 'both'
export const LABEL_MM: Record<LabelSize, [number, number]> = { small: [30, 10], medium: [50, 25], large: [100, 50] }
export interface LabelData { code: string; /** Web address for the QR, so a normal phone camera opens the item. */ link?: string; name: string; itemCode?: string; unit?: string; category?: string }

export function symbolImage(text: string, kind: 'code128' | 'qrcode'): string {
  const c = document.createElement('canvas')
  bwipjs.toCanvas(c, kind === 'qrcode' ? { bcid: 'qrcode', text, scale: 3 } : { bcid: 'code128', text, scale: 3, height: 10, includetext: false })
  return c.toDataURL('image/png')
}
/** A small label has 4 mm for the QR: too little for a web address, so it keeps the short code. */
export const qrText = (l: LabelData, size: LabelSize) => (size !== 'small' && l.link) || l.code
/** Cells per A4 page for a label size (5mm margins, 2mm gaps). */
export function a4Grid(size: LabelSize) {
  const [w, h] = LABEL_MM[size]; const m = 5, g = 2
  return { cols: Math.max(1, Math.floor((210 - 2 * m + g) / (w + g))), rows: Math.max(1, Math.floor((297 - 2 * m + g) / (h + g))), w, h, m, g }
}
export function expandCopies(labels: LabelData[], copies: number): LabelData[] {
  const n = Math.max(1, Math.min(500, Math.trunc(copies) || 1))
  return labels.flatMap((l) => Array.from({ length: n }, () => l))
}
function drawLabel(doc: jsPDF, l: LabelData, x: number, y: number, w: number, h: number, mode: SymbolMode, size: LabelSize) {
  const pad = size === 'small' ? 0.8 : 2
  const fs = size === 'small' ? 5 : size === 'medium' ? 8 : 14
  doc.setFontSize(fs); doc.setFont('helvetica', 'bold')
  const nameH = size === 'small' ? 2.2 : size === 'medium' ? 4 : 7
  doc.text(doc.splitTextToSize(l.name, w - 2 * pad)[0] ?? '', x + pad, y + pad + nameH * 0.7)
  const top = y + pad + nameH, avail = h - 2 * pad - nameH - (size === 'small' ? 1.8 : 3.5)
  const wantQr = mode !== 'code128', wantBar = mode !== 'qr'
  let cx = x + pad
  if (wantQr) { const s = Math.min(avail, h - 2 * pad); doc.addImage(symbolImage(qrText(l, size), 'qrcode'), 'PNG', cx, top, s, Math.min(s, avail)); cx += s + 1 }
  if (wantBar) doc.addImage(symbolImage(l.code, 'code128'), 'PNG', cx, top, x + w - pad - cx, Math.max(avail, 2))
  doc.setFontSize(fs - 1); doc.setFont('helvetica', 'normal')
  doc.text(l.itemCode ? `${l.code} · ${l.itemCode}` : l.code, x + pad, y + h - pad)
}
/** One label per page at the exact label size (roll printers). */
export function buildRollPdf(labels: LabelData[], size: LabelSize, mode: SymbolMode): Blob {
  const [w, h] = LABEL_MM[size]
  const doc = new jsPDF({ unit: 'mm', format: [w, h], orientation: w >= h ? 'landscape' : 'portrait' })
  labels.forEach((l, i) => { if (i > 0) doc.addPage([w, h], w >= h ? 'landscape' : 'portrait'); drawLabel(doc, l, 0, 0, w, h, mode, size) })
  return doc.output('blob')
}
/** A4 sheet grid. */
export function buildSheetPdf(labels: LabelData[], size: LabelSize, mode: SymbolMode): Blob {
  const { cols, rows, w, h, m, g } = a4Grid(size)
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const per = cols * rows
  labels.forEach((l, i) => {
    if (i > 0 && i % per === 0) doc.addPage()
    const k = i % per
    const x = m + (k % cols) * (w + g), y = m + Math.floor(k / cols) * (h + g)
    doc.setDrawColor(200); doc.rect(x, y, w, h)
    drawLabel(doc, l, x, y, w, h, mode, size)
  })
  return doc.output('blob')
}
export const labelFileName = (name: string, d = new Date()) => `label_${name.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 30)}_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.pdf`
