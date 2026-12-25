/**
 * Port of core/services/purchase_export_service.dart + purchase_pdf.dart + purchase_invoice_pdf_layout.dart
 * (+ pdf_text_safe.dart, amount_in_words, pdf_actions.dart). Drawn with jsPDF; FINAL TOTAL is the server value.
 */
import { jsPDF } from 'jspdf'
import { api, bizPath } from '@/api/client'
import type { BusinessBrief } from '@/api/types'
import { displayPurchaseRate, displaySellingRate, headerCommission, lineWeightKg, purchaseRateSuffix, sellingRateSuffix } from '../domain/detailDisplay'
import { landingGross } from '../domain/detailDisplay'
import { PURCHASE_STATUS_LABEL, statusOf, type TradePurchase, type TradePurchaseLine } from '../domain/tradePurchase'

export interface PdfActionResult { ok: boolean; message: string }

/* ---- pdf_text_safe.dart ---- */
export const PDF_EMPTY = '-'
const SEP = ' | '
export function safePdfText(raw: string | null | undefined): string {
  if (raw == null) return ''
  return raw
    .replaceAll('₹', 'Rs.').replaceAll('—', '-').replaceAll('–', '-').replaceAll('→', ' to ').replaceAll('←', '<-').replaceAll('↔', '<->')
    .replaceAll('·', SEP).replaceAll('•', '-').replaceAll('…', '...').replaceAll('’', "'").replaceAll('‘', "'").replaceAll('“', '"').replaceAll('”', '"')
    .replaceAll('�', '').replaceAll('\u0000', '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/[ \t]+/g, ' ').trim()
}
const empty = (s: string | null | undefined) => (s?.trim() ? safePdfText(s) : PDF_EMPTY)

/* ---- number / date formats ---- */
const num2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const num0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
export const rsPdf = (n: number) => `Rs. ${num2.format(n)}`
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dd = (n: number) => String(n).padStart(2, '0')
const dateFmt = (d: Date) => `${dd(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
const dateTimeFmt = (d: Date) => {
  const h = d.getHours() % 12 || 12
  return `${dateFmt(d)}, ${dd(h)}:${dd(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}

/* ---- amount_in_words ---- */
const UNITS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const two = (n: number) => (n < 20 ? UNITS[n]! : n % 10 === 0 ? TENS[Math.floor(n / 10)]! : `${TENS[Math.floor(n / 10)]} ${UNITS[n % 10]}`)
const three = (n: number) => (n < 100 ? two(n) : n % 100 === 0 ? `${two(Math.floor(n / 100))} hundred` : `${two(Math.floor(n / 100))} hundred ${two(n % 100)}`)
export function amountInWordsInr(amount: number): string {
  let n = Math.floor(amount)
  const paise = Math.min(99, Math.max(0, Math.round((amount - n) * 100)))
  if (n === 0 && paise === 0) return 'Zero rupees only'
  const parts: string[] = []
  if (n >= 10_000_000) { parts.push(`${three(Math.floor(n / 10_000_000))} crore`); n %= 10_000_000 }
  if (n >= 100_000) { parts.push(`${three(Math.floor(n / 100_000))} lakh`); n %= 100_000 }
  if (n >= 1000) { parts.push(`${three(Math.floor(n / 1000))} thousand`); n %= 1000 }
  if (n > 0) parts.push(three(n))
  let rupees = parts.join(' ').trim() || 'zero'
  rupees = `${rupees[0]!.toUpperCase()}${rupees.slice(1)} rupees`
  if (paise > 0) { const p = two(paise); return `${rupees} and ${p[0]!.toUpperCase()}${p.slice(1)} paise only` }
  return `${rupees} only`
}

/* ---- purchase_pdf.dart: file name ---- */
export function buildPurchaseSharePdfFileName(p: TradePurchase, fullInvoice = false): string {
  const d = p.purchaseDate
  const raw = (p.supplierName ?? '').trim().toUpperCase()
  let slug = raw.replace(/[^A-Z0-9]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '')
  if (!slug) slug = 'PURCHASE'
  if (slug.length > 40) slug = slug.slice(0, 40)
  const suffix = fullInvoice ? '_full' : ''
  if (slug === 'PURCHASE') return `PO_${p.humanId.replace(/[^\w-]+/g, '_')}_${d.getFullYear()}_${dd(d.getMonth() + 1)}_${dd(d.getDate())}${suffix}.pdf`
  return `PO_${slug}_${dd(d.getDate())}_${MONTHS[d.getMonth()]!.toUpperCase()}_${d.getFullYear()}${suffix}.pdf`
}

/* ---- purchase_export_service.dart: validation ---- */
const UNABLE = { export: 'Unable to export PDF. Please try again.', print: 'Unable to print PDF. Please try again.', share: 'Unable to share PDF. Please try again.' }
export function validatePurchaseForExport(p: TradePurchase): { ok: boolean; message?: string } {
  if (!p.lines.length) return { ok: false, message: 'This purchase has no line items to export.' }
  if (!Number.isFinite(p.totalAmount) || p.totalAmount < 0) return { ok: false, message: UNABLE.export }
  if (p.lines.some((l) => !Number.isFinite(l.qty) || l.qty < 0)) return { ok: false, message: 'One or more line quantities are invalid.' }
  return { ok: true }
}

/* ---- purchase_invoice_pdf_layout.dart: numbers ---- */
const KPO_TITLE = 'New Harisree Agency Purchase Order'
const hasItemCharges = (p: TradePurchase) => p.lines.some((l) => l.freightValue != null || l.deliveredRate != null || l.billtyRate != null)
const lineRollup = (l: TradePurchaseLine) => l.lineTotal ?? landingGross(l)
export function summaryBreakdown(p: TradePurchase) {
  const sumLineMoney = p.lines.reduce((s, l) => s + lineRollup(l), 0)
  const hd = Math.min(100, p.discount ?? 0)
  const afterHeader = sumLineMoney * (1 - hd / 100)
  const lc = hasItemCharges(p)
  const freight = lc || p.freightType === 'included' ? 0 : (p.freightAmount ?? 0)
  return {
    sumLineMoney, afterHeader, headerDiscountAmount: sumLineMoney - afterHeader, freight,
    commission: headerCommission(p, afterHeader),
    billty: lc ? 0 : (p.billtyRate ?? 0),
    delivered: lc ? 0 : (p.deliveredRate ?? 0),
  }
}
function commissionBrokerLine(p: TradePurchase, commission: number): string | null {
  if (commission <= 1e-9) return null
  const mode = p.commissionMode.trim().toLowerCase()
  if (mode === 'percent' && p.commissionPercent != null) {
    const c = p.commissionPercent
    return `Commission: ${c === Math.round(c) ? Math.round(c) : c.toFixed(1)}%`
  }
  const cm = p.commissionMoney
  if (cm == null) return 'Commission: (see totals)'
  const per: Record<string, string> = { flat_invoice: ' (once on bill)', flat_kg: ' / kg', flat_bag: ' / bag', flat_box: ' / box', flat_tin: ' / tin' }
  return per[mode] ? `Commission: ${rsPdf(cm)}${per[mode]}` : 'Commission: (see totals)'
}
function commissionLabel(p: TradePurchase): string {
  const mode = p.commissionMode.trim().toLowerCase()
  if (mode === 'percent' && p.commissionPercent != null) return `Broker commission (${num0.format(p.commissionPercent)}%)`
  const m: Record<string, string> = {
    flat_invoice: 'Broker commission (fixed, bill)', flat_kg: 'Broker commission (per kg x total kg)', flat_bag: 'Broker commission (per bag x qty)',
    flat_box: 'Broker commission (per box x qty)', flat_tin: 'Broker commission (per tin x qty)',
  }
  return m[mode] ?? 'Broker commission'
}
function weightFooterLine(p: TradePurchase): string | null {
  let kg = 0, bags = 0, boxes = 0, tins = 0
  for (const l of p.lines) {
    kg += lineWeightKg(l)
    const u = l.unit.trim().toLowerCase()
    if (u === 'bag' || u === 'sack') bags += l.qty
    else if (u === 'box') boxes += l.qty
    else if (u === 'tin') tins += l.qty
  }
  const n = (v: number) => (v === Math.round(v) ? String(Math.round(v)) : String(v))
  const parts: string[] = []
  if (bags > 1e-6) parts.push(`${n(bags)} ${bags === 1 ? 'bag' : 'bags'}`)
  if (boxes > 1e-6) parts.push(`${n(boxes)} ${boxes === 1 ? 'box' : 'boxes'}`)
  if (tins > 1e-6) parts.push(`${n(tins)} ${tins === 1 ? 'tin' : 'tins'}`)
  if (kg > 1e-6) parts.push(`${num0.format(kg)} kg`)
  return parts.length ? safePdfText(`Total: ${parts.join(SEP)}`) : null
}
const qtyStr = (unit: string, q: number) => {
  const u = unit.trim().toLowerCase()
  const discrete = ['bag', 'sack', 'box', 'tin', 'piece', 'pcs', 'pc', 'nos', 'packet', 'pkt'].includes(u)
  if (discrete) return Math.round(q).toLocaleString('en-IN')
  const r = Math.round(q)
  if (Math.abs(q - r) < 0.001) return r.toLocaleString('en-IN')
  const s = q.toFixed(2)
  return s.endsWith('0') ? s.slice(0, -1) : s
}
const pRate = (l: TradePurchaseLine) => `${rsPdf(displayPurchaseRate(l))}/${purchaseRateSuffix(l)}`
const sRate = (l: TradePurchaseLine) => { const r = displaySellingRate(l); return r == null ? PDF_EMPTY : `${rsPdf(r)}/${sellingRateSuffix(l)}` }

/** tryFetchPdfLogo: logo as PNG data URL, or null (CORS / network / timeout). */
function fetchLogo(url: string | null | undefined): Promise<string | null> {
  if (!url?.trim() || typeof Image === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    const img = new Image()
    const t = setTimeout(() => resolve(null), 5000)
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      clearTimeout(t)
      try {
        const c = document.createElement('canvas')
        c.width = img.naturalWidth
        c.height = img.naturalHeight
        c.getContext('2d')?.drawImage(img, 0, 0)
        resolve(c.toDataURL('image/png'))
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => { clearTimeout(t); resolve(null) }
    img.src = url
  })
}

/* ---- buildProfessionalPurchaseInvoiceDoc ---- */
/** ``prices`` false = the order for staff: what comes and how much of it, no rate, total, due date or payment. */
export async function buildPurchasePdf(p: TradePurchase, biz: BusinessBrief | null, prices = true): Promise<jsPDF> {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const M = 14, W = 210 - 2 * M, BOTTOM = 297 - M
  const black = [0, 0, 0] as const, muted = [100, 116, 139] as const, border = [203, 213, 225] as const
  let y = M
  const title = safePdfText(biz?.branding_title?.trim() || biz?.name || 'Business')
  const color = (c: readonly number[]) => doc.setTextColor(c[0]!, c[1]!, c[2]!)
  const font = (size: number, bold = false) => { doc.setFontSize(size); doc.setFont('helvetica', bold ? 'bold' : 'normal') }
  const ensure = (h: number) => { if (y + h > BOTTOM) { doc.addPage(); y = M } }
  const text = (s: string, x: number, size: number, opts: { bold?: boolean; c?: readonly number[]; align?: 'left' | 'right' | 'center'; maxW?: number } = {}) => {
    font(size, opts.bold); color(opts.c ?? black)
    const lines = opts.maxW ? (doc.splitTextToSize(s, opts.maxW) as string[]) : [s]
    doc.text(lines, x, y, { align: opts.align ?? 'left', baseline: 'top' })
    return lines.length * size * 0.42
  }
  const hline = (yy: number, w = 0.3) => { doc.setDrawColor(border[0], border[1], border[2]); doc.setLineWidth(w); doc.line(M, yy, M + W, yy) }

  // header
  const logo = await fetchLogo(biz?.branding_logo_url)
  let lx = M
  if (logo) { try { doc.addImage(logo, M, y, 14, 14); lx = M + 17 } catch { /* unsupported image */ } }
  const leftW = (W - (lx - M)) * 0.6, rightX = M + W
  const y0 = y
  y += text(safePdfText(KPO_TITLE), lx, 13, { bold: true, maxW: leftW }) + 1
  if (title) y += text(title, lx, 11, { bold: true, maxW: leftW })
  if (biz?.address?.trim()) y += text(safePdfText(biz.address), lx, 9, { c: muted, maxW: leftW })
  y += text(`Phone: ${empty(biz?.phone)}`, lx, 9)
  if (biz?.gst_number?.trim()) y += text(`GSTIN: ${biz.gst_number}`, lx, 9)
  if (biz?.contact_email?.trim()) y += text(`Email: ${biz.contact_email}`, lx, 9)
  const leftEnd = y
  y = y0
  y += text('Order', rightX, 11, { bold: true, align: 'right' }) + 1
  y += text(`No. ${empty(p.humanId)}`, rightX, 9, { align: 'right' })
  if (p.invoiceNumber?.trim()) y += text(`Bill / ref: ${safePdfText(p.invoiceNumber)}`, rightX, 9, { c: muted, align: 'right' })
  y += text(`Date: ${dateFmt(p.purchaseDate)}`, rightX, 9, { align: 'right' })
  if (prices && p.paymentDays != null) y += text(`Payment days: ${p.paymentDays}`, rightX, 9, { align: 'right' })
  if (prices && p.dueDate) y += text(`Due: ${dateFmt(p.dueDate)}`, rightX, 9, { align: 'right' })
  if (prices || statusOf(p) === 'cancelled') y += text(`Status: ${PURCHASE_STATUS_LABEL[statusOf(p)]}`, rightX, 9, { c: muted, align: 'right' })
  y = Math.max(y, leftEnd) + 3
  hline(y)
  y += 4

  // supplier / broker
  const s = summaryBreakdown(p)
  const colW = W / 2, top = y
  const block = (x: number, head: string, rows: { t: string; bold?: boolean; c?: readonly number[] }[]) => {
    let yy = top
    y = yy; yy += text(head, x + 2, 8.5, { bold: true }) + 1.5
    for (const r of rows) { y = yy; yy += text(r.t, x + 2, 9, { bold: r.bold, c: r.c, maxW: colW - 4 }) }
    return yy
  }
  const commLine = prices ? commissionBrokerLine(p, s.commission) : null
  const e1 = block(M, 'Supplier', [
    { t: empty(p.supplierName), bold: true }, { t: `Phone: ${empty(p.supplierPhone)}` },
    ...(p.supplierAddress?.trim() ? [{ t: safePdfText(p.supplierAddress), c: muted }] : []), { t: `GSTIN: ${empty(p.supplierGst)}` },
  ])
  const e2 = block(M + colW, 'Broker', [
    { t: empty(p.brokerName), bold: true }, { t: `Phone: ${empty(p.brokerPhone)}` },
    ...(commLine ? [{ t: commLine }] : []), ...(p.brokerLocation?.trim() ? [{ t: safePdfText(p.brokerLocation), c: muted }] : []),
  ])
  const bottom = Math.max(e1, e2) + 2
  doc.setDrawColor(border[0], border[1], border[2]); doc.setLineWidth(0.3)
  doc.rect(M, top - 2, W, bottom - top + 2); doc.line(M + colW, top - 2, M + colW, bottom)
  y = bottom + 5

  // line items table
  const cols = [
    { h: 'Item', w: 0, a: 'left' as const }, { h: 'Qty', w: 16, a: 'right' as const }, { h: 'Unit', w: 14, a: 'center' as const },
    ...(prices ? [{ h: 'P Rate', w: 30, a: 'right' as const }, { h: 'S Rate', w: 30, a: 'right' as const }, { h: 'Total', w: 28, a: 'right' as const }] : [{ h: 'Kg', w: 24, a: 'right' as const }]),
  ]
  cols[0]!.w = W - cols.slice(1).reduce((a, c) => a + c.w, 0)
  const drawRow = (cells: string[], bold: boolean) => {
    font(8, bold)
    const wrapped = cells.map((c, i) => (i === 0 ? (doc.splitTextToSize(c, cols[0]!.w - 3) as string[]).slice(0, 3) : [c]))
    const h = Math.max(...wrapped.map((w) => w.length)) * 3.4 + 2.6
    ensure(h)
    let x = M
    doc.setDrawColor(border[0], border[1], border[2]); doc.setLineWidth(0.25)
    cols.forEach((c, i) => {
      doc.rect(x, y, c.w, h)
      color(black); font(i >= 3 && !bold ? 7.5 : 8, bold)
      const tx = c.a === 'left' ? x + 1.5 : c.a === 'right' ? x + c.w - 1.5 : x + c.w / 2
      doc.text(wrapped[i]!, tx, y + 1.5, { align: c.a, baseline: 'top' })
      x += c.w
    })
    y += h
  }
  drawRow(cols.map((c) => c.h), true)
  for (const l of p.lines) drawRow([safePdfText(l.itemName), qtyStr(l.unit, l.qty), safePdfText(l.unit.trim()), ...(prices ? [pRate(l), sRate(l), rsPdf(lineRollup(l))] : [num0.format(lineWeightKg(l))])], false)
  y += 5

  // summary
  const recomputed = s.afterHeader + s.freight + s.commission + s.delivered + s.billty
  const mismatch = Math.abs(recomputed - p.totalAmount) > 0.02
  const sumRow = (label: string, value: string, bold = false) => {
    ensure(7)
    text(label, M + W - 72, bold ? 10 : 8.5, { bold, align: 'right' })
    text(value, M + W, bold ? 11 : 8.5, { bold, align: 'right' })
    y += bold ? 6 : 4.6
  }
  if (prices) {
  sumRow('Subtotal (incl. line tax)', rsPdf(s.sumLineMoney))
  if (s.headerDiscountAmount > 0.001) sumRow('Header discount', `- ${rsPdf(s.headerDiscountAmount)}`)
  sumRow('Net after discount', rsPdf(s.afterHeader))
  if (s.freight > 0) sumRow('Freight', rsPdf(s.freight))
  if (s.commission > 0) sumRow(commissionLabel(p), rsPdf(s.commission))
  if (s.delivered > 0) sumRow('Delivered / other', rsPdf(s.delivered))
  if (s.billty > 0) sumRow('Billty / charges', rsPdf(s.billty))
  y += 1.5
  sumRow('FINAL TOTAL', rsPdf(p.totalAmount), true)
  if (mismatch) { ensure(5); y += text('Note: Recomputed total does not match stored total; FINAL TOTAL is the server value.', M + W, 8, { c: muted, align: 'right' }) }
  }
  y += 4

  // footer
  ensure(48)
  hline(y, 0.2)
  y += 3
  y += text(`Generated: ${dateTimeFmt(new Date())}`, M, 8.5, { c: muted })
  if (prices) y += text(`Amount in words: ${amountInWordsInr(p.totalAmount)}`, M, 9, { maxW: W }) + 0.5
  const wl = weightFooterLine(p)
  if (wl) y += text(wl, M, 9)
  if (p.invoiceNumber?.trim()) y += text(`Reference: ${safePdfText(p.invoiceNumber)}`, M, 8.5, { c: muted })
  y += 6
  const sigTop = y
  text('Received / verified', M, 8.5, { c: muted })
  y = sigTop + 12
  doc.setDrawColor(border[0], border[1], border[2]); doc.setLineWidth(0.3); doc.line(M, y, M + 45, y)
  y = sigTop
  text(`For ${title || 'Business'}`, M + W, 9, { bold: true, align: 'right' })
  y = sigTop + 12
  text('Authorised signatory', M + W, 8.5, { c: muted, align: 'right' })
  y += 4
  text('(stamp)', M + W, 8.5, { c: muted, align: 'right' })
  return doc
}

/* ---- pdf_actions.dart ---- */
async function shareBlob(blob: Blob, filename: string, subject: string): Promise<PdfActionResult> {
  const file = new File([blob], filename, { type: 'application/pdf' })
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: subject })
      return { ok: true, message: 'PDF ready to share' }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return { ok: true, message: 'PDF ready to share' }
    }
  }
  downloadBlob(blob, filename)
  return { ok: true, message: 'PDF download started' }
}
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
function printBlob(blob: Blob, filename: string): PdfActionResult {
  // Phones and tablets cannot print a PDF from a hidden frame: save it so it opens in the PDF viewer, which has Print.
  const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches
  if (touch) { downloadBlob(blob, filename); return { ok: true, message: 'PDF saved. Open it and tap Print.' } }
  const url = URL.createObjectURL(blob)
  // Most reliable on a PC: the browser's own PDF viewer in a new tab (it has a Print button and Ctrl+P).
  const tab = window.open(url, '_blank')
  if (tab) { setTimeout(() => URL.revokeObjectURL(url), 600_000); return { ok: true, message: 'PDF opened in a new tab. Press Print there (Ctrl+P).' } }
  const frame = document.createElement('iframe')
  // Pop-ups blocked: try printing from an off-screen frame. A 0x0 frame makes Chrome print a blank page or nothing: give it a real page size, keep it off screen.
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;opacity:0;pointer-events:none'
  frame.setAttribute('aria-hidden', 'true')
  const fallback = () => { if (!window.open(url, '_blank')) downloadBlob(blob, filename) }
  frame.onload = () => {
    setTimeout(() => { try { frame.contentWindow?.focus(); frame.contentWindow?.print() } catch { fallback() } }, 500)
  }
  frame.onerror = fallback
  frame.src = url
  document.body.appendChild(frame)
  setTimeout(() => { frame.remove(); URL.revokeObjectURL(url) }, 180_000)
  return { ok: true, message: 'Print dialog opened' }
}

/** The number as wa.me wants it. Ten digits are an Indian mobile number. */
export function waNumber(phone: string | null | undefined): string {
  const d = (phone ?? '').replace(/\D/g, '').replace(/^00/, '').replace(/^0(?=\d{10}$)/, '')
  return d.length === 10 ? (/^[6-9]/.test(d) ? `91${d}` : '') : d.length >= 11 && d.length <= 15 ? d : ''
}
const ready = new Map<string, File>() // made once: a phone allows sharing only right after a tap, and making the PDF can take longer
/** Phone: its share screen, with the PDF. Computer: the PDF is saved and WhatsApp opens. */
export async function sendOnWhatsApp(bid: string, p: TradePurchase, biz: BusinessBrief | null, who: 'supplier' | 'staff'): Promise<PdfActionResult> {
  const check = validatePurchaseForExport(who === 'staff' ? { ...p, totalAmount: 0 } : p)
  if (!check.ok) return { ok: false, message: check.message ?? UNABLE.share }
  const key = `${who}:${bid}:${JSON.stringify(p)}`
  let file = ready.get(key)
  if (!file) {
    const name = buildPurchaseSharePdfFileName(p).replace(/^PO_/, who === 'staff' ? 'ORDER_' : 'PO_')
    file = new File([(await buildPurchasePdf(p, biz, who === 'supplier')).output('blob')], name, { type: 'application/pdf' })
    if (ready.size > 5) ready.clear()
    ready.set(key, file)
  }
  const touch = matchMedia('(pointer: coarse)').matches
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  if (touch && nav.share && nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file], title: `Order ${p.humanId}` }); return { ok: true, message: '' } } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return { ok: true, message: '' } // closed without choosing anybody
      if (e instanceof DOMException && e.name === 'NotAllowedError') return { ok: false, message: 'The PDF is ready. Tap once more.' }
    }
  }
  downloadBlob(file, file.name)
  const text = encodeURIComponent(`Order ${p.humanId}, ${dateFmt(p.purchaseDate)}`)
  window.open(`https://wa.me/${who === 'supplier' ? waNumber(p.supplierPhone) : ''}?text=${text}`, '_blank', 'noopener')
  return { ok: true, message: 'The PDF is saved. Add it to the chat in WhatsApp.' }
}

/* ---- purchase_export_service.dart ---- */
const inFlight = new Set<string>()
async function reportExportFailure(bid: string, p: TradePurchase, operation: string) {
  try {
    await api(bizPath(bid, '/notifications/client-event'), {
      method: 'POST',
      body: {
        kind: 'export_failed', title: 'PDF export failed', body: `Could not ${operation} purchase ${p.humanId}. Please try again.`,
        priority: 'critical', category: 'system', action_route: `/purchase/detail/${p.id}`, dedupe_key: `export_failed:${p.id}:${operation}`,
        related_purchase_id: p.id,
      },
    })
  } catch { /* best effort */ }
}
async function runExport(bid: string, p: TradePurchase, biz: BusinessBrief | null, op: 'share' | 'print' | 'export', act: (blob: Blob, name: string, subject: string) => Promise<PdfActionResult> | PdfActionResult) {
  if (inFlight.has(p.id)) return { ok: false, message: 'Export already in progress for this purchase.' }
  inFlight.add(p.id)
  try {
    const v = validatePurchaseForExport(p)
    if (!v.ok) return { ok: false, message: v.message ?? UNABLE[op] }
    try {
      const doc = await buildPurchasePdf(p, biz)
      const r = await act(doc.output('blob'), buildPurchaseSharePdfFileName(p), `${p.supplierName ?? 'Purchase'} - ${p.humanId}`)
      if (!r.ok) await reportExportFailure(bid, p, op)
      return r
    } catch {
      await reportExportFailure(bid, p, op)
      return { ok: false, message: UNABLE[op] }
    }
  } finally {
    inFlight.delete(p.id)
  }
}

type Fn = (bid: string, p: TradePurchase, business: BusinessBrief | null) => Promise<PdfActionResult>
export const sharePurchasePdf: Fn = (bid, p, biz) => runExport(bid, p, biz, 'share', shareBlob)
export const printPurchasePdf: Fn = (bid, p, biz) => runExport(bid, p, biz, 'print', (blob, name) => printBlob(blob, name))
export const downloadPurchasePdf: Fn = (bid, p, biz) =>
  runExport(bid, p, biz, 'export', (blob, name) => { downloadBlob(blob, name); return { ok: true, message: 'PDF download started' } })
