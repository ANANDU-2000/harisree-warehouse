import { describe, expect, it } from 'vitest'
import type { Card, CardLine } from '@/features/assistant/purchaseDraft'
import { draftToBody, initialDraft, type LineDraft } from '../domain/purchaseDraft'
import { fromPage, toPage, unfinished, voiceKnowsAll } from './fromCard'

const ok = (id: string, name: string) => ({ id, name, state: 'ok' as const, candidates: [] })
const line = (id: string, name: string, qty: number, bagRate: number): CardLine => ({
  item: ok(id, name), qty, unit: 'bag', rate: bagRate / 50, rate_basis_key: 'per_kg', rate_basis: 'per kg', kg_per_bag: 50, tax_percent: 5, selling_rate: null, selling_basis_key: null, selling_note: null, no_selling_rate: true, hint: null, last_rate: null, issues: [],
  wire: { catalog_item_id: id, item_name: name, qty, unit: 'bag', landing_cost: bagRate, kg_per_unit: 50, landing_cost_per_kg: bagRate / 50, tax_percent: 5, hsn_code: '1701' },
})
const half: CardLine = { ...line('i2', 'BELLAM', 5, 0), rate: null, wire: null, issues: [{ line: 1, field: 'rate', message: 'What rate?' }] }
const card = (lines: CardLine[], more: Partial<Card> = {}): Card => ({
  supplier: ok('s1', 'SREE'), lines, purchase_date: '2026-12-20', invoice_number: 'A-7', gst_inclusive: false, confirm_date: false, broker: null, request_id: 'req', total: null, issues: [], ready: true, ask_rates: true, extras_asked: true,
  terms: { broker_id: 'b1', broker_name: 'RAVI', payment_days: 10, commission_mode: 'flat_bag', commission_percent: null, commission_money: 5, freight_amount: 300, freight_type: 'included', discount: 2 }, ...more,
})
const three = card([line('i1', 'SUGAR', 20, 1900), half, line('i3', 'RAVA', 4, 1200)])

describe('one purchase, on the page and in the talk', () => {
  it('puts every field on the page; an unfinished item waits', () => {
    const p = toPage(three, initialDraft())
    expect(p).toMatchObject({ supplierId: 's1', supplierName: 'SREE', brokerId: 'b1', brokerName: 'RAVI', paymentDays: 10, headerDiscountPercent: 2, commissionMode: 'flat_bag', commissionMoney: 5, commissionPercent: null, freightAmount: 300, freightType: 'included', invoiceNumber: 'A-7' })
    expect(p.lines.map((l) => [l.itemName, l.qty, l.landingCost, l.kgPerUnit])).toEqual([['SUGAR', 20, 1900, 50], ['RAVA', 4, 1200, 50]])
    expect(draftToBody(p)).toMatchObject({ purchase_date: '2026-12-20', commission_mode: 'flat_bag', commission_money: '5.0000', discount: '2.00' })
    expect(unfinished(three).map((x) => x.i)).toEqual([1])
  })
  it('comes back the same, in the same order, so "the second one" stays the second', () => {
    const d = fromPage(toPage(three, initialDraft()), three)
    expect(d.lines.map((l) => l.catalog_item_id)).toEqual(['i1', 'i2', 'i3'])
    expect(d.lines[0]).toMatchObject({ rate: 38, rate_basis: 'per kg', no_selling_rate: true }) // as it was said, not turned into a bag price
    expect(d).toMatchObject({ supplier_id: 's1', request_id: 'req', invoice_number: 'A-7', extras_asked: true, terms: { broker_id: 'b1', payment_days: 10, commission_mode: 'flat_bag', commission_money: 5, discount: 2, freight_amount: 300 } })
  })
  it('a hand change wins, a line taken off stays off, a line added by hand is known to the voice', () => {
    const p = toPage(three, initialDraft())
    const added: LineDraft = { catalogItemId: 'i4', itemName: 'OIL', qty: 3, unit: 'tin', landingCost: 2400 }
    const d = fromPage({ ...p, paymentDays: 30, lines: [{ ...p.lines[0]!, qty: 25, sellingPrice: 2000 }, added] }, three)
    expect(d.lines.map((l) => l.catalog_item_id)).toEqual(['i1', 'i2', 'i4'])
    expect(d.lines[0]).toMatchObject({ qty: 25, rate: 1900, rate_basis: 'per bag', selling_rate: 2000, selling_rate_basis: 'per_bag' })
    expect(d.lines[2]).toMatchObject({ qty: 3, unit: 'tin', rate: 2400 })
    expect(d.terms).toMatchObject({ payment_days: 30 })
  })
  it('what only the page knows is kept, and then only its own button may save', () => {
    const c = card([line('i1', 'SUGAR', 20, 1900)])
    const p = toPage(c, initialDraft())
    expect(voiceKnowsAll(c, p)).toBe(true)
    const own = { ...p, lines: [{ ...p.lines[0]!, lineDiscountPercent: 3 }] }
    const again = toPage(card([line('i1', 'SUGAR', 30, 1900)]), own)
    expect(again.lines[0]).toMatchObject({ qty: 30, lineDiscountPercent: 3 })
    expect(voiceKnowsAll(c, own)).toBe(false)
    expect(voiceKnowsAll(c, { ...p, deliveredRate: 40 })).toBe(false)
  })
  it('a page filled by hand before the talk', () => {
    const d = fromPage({ ...initialDraft(), supplierId: 's9', supplierName: 'X' }, null)
    expect(d).toMatchObject({ supplier_id: 's9', lines: [], ask_rates: true })
    expect(d.request_id).toHaveLength(32)
  })
})
