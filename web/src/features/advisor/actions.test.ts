import { beforeEach, describe, expect, it, vi } from 'vitest'
import { initialDraft, type LineDraft } from '@/features/purchase/domain/purchaseDraft'
import { changes, did, forget, note } from './actions'

const line = (over: Partial<LineDraft> = {}): LineDraft => ({ catalogItemId: 'a', itemName: 'RICE', qty: 10, unit: 'bag', landingCost: 2000, ...over })
const draft = (...lines: LineDraft[]) => ({ ...initialDraft(), supplierId: 's', supplierName: 'SURAJ', lines })
beforeEach(() => { vi.useRealTimers(); forget() })

describe('what the person did', () => {
  it('says each change of the purchase, and no money for staff', () => {
    const all = changes(draft(line()), draft(line({ qty: 100, landingCost: 2100 }), line({ catalogItemId: 'b', itemName: 'SUGAR' })), true)
    expect(all).toEqual(['Changed the quantity of RICE from 10 bag to 100 bag', 'Changed the purchase rate of RICE from ₹2000 to ₹2100', 'Added SUGAR, 10 bag'])
    expect(changes(draft(line()), draft(line({ landingCost: 2100, sellingPrice: 2200 })), false)).toEqual([])
    expect(changes(draft(line()), draft(), true)).toEqual(['Took RICE off the purchase'])
  })
  it('keeps ten, for ten minutes, without phone numbers', () => {
    vi.useFakeTimers()
    note('Called +91 98470 12345')
    expect(did()).toEqual(['Called'])
    for (let i = 0; i < 12; i++) note(`Step ${i}`)
    expect(did()).toHaveLength(10)
    expect(did().at(-1)).toBe('Step 11')
    vi.advanceTimersByTime(11 * 60_000)
    expect(did()).toEqual([])
  })
})
