import { describe, expect, it } from 'vitest'
import { parseTradePurchase } from '../domain/tradePurchase'
import { amountInWordsInr, buildPurchasePdf, buildPurchaseSharePdfFileName, safePdfText, summaryBreakdown, validatePurchaseForExport, waNumber } from './purchasePdf'

const p = parseTradePurchase({
  id: 'a1', human_id: 'PUR-2026-0007', purchase_date: '2026-12-05', supplier_name: 'Ravi Traders & Co', total_amount: '27775',
  paid_amount: '0', status: 'confirmed', derived_status: 'confirmed', discount: '0', commission_mode: 'percent', commission_percent: '1',
  lines: [{ id: 'l1', item_name: 'SUGAR 50KG', qty: '10', unit: 'bag', landing_cost: '2750', kg_per_unit: '50', landing_cost_per_kg: '55', line_total: '27500' }],
})

describe('purchase PDF (purchase_pdf.dart / purchase_invoice_pdf_layout.dart)', () => {
  it('file name from supplier slug and date', () => {
    expect(buildPurchaseSharePdfFileName(p)).toBe('PO_RAVI_TRADERS_CO_05_DEC_2026.pdf')
    expect(buildPurchaseSharePdfFileName({ ...p, supplierName: null })).toBe('PO_PUR-2026-0007_2026_12_05.pdf')
  })
  it('amount in words (Indian system)', () => {
    expect(amountInWordsInr(27775)).toBe('Twenty seven thousand seven hundred seventy five rupees only')
    expect(amountInWordsInr(12345678.5)).toBe('One crore twenty three lakh forty five thousand six hundred seventy eight rupees and Fifty paise only')
    expect(amountInWordsInr(0)).toBe('Zero rupees only')
  })
  it('ASCII-safe text', () => {
    expect(safePdfText('₹10 — a · b → c')).toBe('Rs.10 - a | b to c')
  })
  it('summary uses stored line totals and the backend commission rule', () => {
    const s = summaryBreakdown(p)
    expect(s.sumLineMoney).toBe(27500)
    expect(s.commission).toBe(275)
    expect(s.afterHeader + s.commission).toBe(p.totalAmount)
  })
  it('validation', () => {
    expect(validatePurchaseForExport({ ...p, lines: [] }).message).toBe('This purchase has no line items to export.')
    expect(validatePurchaseForExport(p).ok).toBe(true)
  })
  it('the order for staff has no money in it', async () => {
    const biz = { id: 'b', name: 'Harisree', role: 'owner', phone: '9876500000' }
    const raw = async (prices: boolean) => [...(await buildPurchasePdf({ ...p, paymentDays: 15 }, biz, prices)).output().matchAll(/\((.*?)\) Tj/g)].map((m) => m[1]).join('\n')
    const money = /Rs\.|2,?750|27,?775|27,?500|\bRate|FINAL TOTAL|Subtotal|rupees|Commission|Due|Payment|Status/i
    expect(await raw(true)).toMatch(money)
    const staff = await raw(false)
    expect(staff).not.toMatch(money)
    expect(staff).toContain('SUGAR 50KG')
    expect(staff).toContain('500')
  })
  it('numbers for wa.me', () => {
    expect(['98765 43210', '+91 98765 43210', '098765 43210', '+971 50 123 4567', '12345', '1234567890', '', null].map(waNumber)).toEqual(['919876543210', '919876543210', '919876543210', '971501234567', '', '', '', ''])
  })
  it('builds a PDF document', async () => {
    const doc = await buildPurchasePdf(p, { id: 'b', name: 'Harisree', role: 'owner', phone: '9876500000' })
    const out = doc.output('arraybuffer')
    expect(new TextDecoder().decode(out.slice(0, 5))).toBe('%PDF-')
    expect(doc.getNumberOfPages()).toBe(1)
  })
})
