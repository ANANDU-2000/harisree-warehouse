import { describe, expect, it } from 'vitest'
import { withNew } from '@/features/advisor/liveTalk'
import { commissionOf, commissionText, draftOf, offerText, type Card } from './purchaseDraft'

const missing = (name: string) => ({ id: null, name, state: 'missing' as const, candidates: [] })
const line = { item: missing('NEW RICE'), qty: 5, unit: 'bag', rate: 900, rate_basis_key: 'per_bag', rate_basis: null, kg_per_bag: null, tax_percent: null, selling_rate: null, selling_basis_key: null, selling_note: null, hint: null, last_rate: null, issues: [] }
const card = {
  supplier: { id: 's1', name: 'SREE', state: 'ok', candidates: [] }, lines: [{ ...line, item: { id: 'i1', name: 'SUGAR', state: 'ok', candidates: [] } }, line], purchase_date: '2026-12-25', invoice_number: null, gst_inclusive: false, confirm_date: false,
  terms: { broker_id: null, payment_days: 7, commission_mode: null, commission_percent: null, commission_money: null, freight_amount: null, freight_type: null, discount: null },
  broker: missing('Ravi'), request_id: 'r', total: null, issues: [], ready: false, commission_said: 5, extras_asked: true,
} as unknown as Card

describe('the purchase form that goes back to the server', () => {
  it('keeps an open commission and the question already asked, and drops them for another supplier', () => {
    expect(draftOf(card)).toMatchObject({ broker: 'Ravi', commission_said: 5, extras_asked: true, terms: { payment_days: 7 } })
    const fresh = draftOf(card, true)
    expect([fresh.commission_said, fresh.extras_asked, fresh.terms]).toEqual([undefined, undefined, undefined])
  })
  it('puts the new name where it was missing and leaves the rest alone', () => {
    const b = withNew({ card, what: 'broker', name: 'Ravi' }, { id: 'b9', name: 'RAVI' })
    expect(draftOf(b)).toMatchObject({ broker: undefined, terms: { broker_id: 'b9', payment_days: 7 } })
    const i = withNew({ card, what: 'item', name: 'NEW RICE' }, { id: 'i9', name: 'NEW RICE 26 KG' })
    expect(i.lines.map((l) => l.item.id)).toEqual(['i1', 'i9'])
    expect(withNew({ card, what: null, name: '' }, { id: 'x', name: 'X' })).toBe(card)
  })
  it('says a commission and an offer in short words', () => {
    expect(commissionText(commissionOf(5, 'flat_bag'))).toBe('₹5 a bag')
    expect(commissionText(commissionOf(1.5, 'percent'))).toBe('1.5%')
    expect(offerText({ broker_name: 'RAVI', payment_days: 14, ...commissionOf(500, 'flat_invoice'), discount: 1 })).toBe('RAVI, 14 days, commission ₹500 for the bill, discount 1%')
  })
})
