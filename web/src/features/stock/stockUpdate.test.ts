import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import {
  approvalNote, composeReason, differenceText, historyLabel, itemIsFresh, lastPhysicalLabel, parseEnteredQty, parseStaleConflict, qtyErrorText,
  runWithStockVersionRetry, seedQty, stockDisplayPrimary, stockVersionOf, validateOpening,
} from './stockUpdate'

const stale = (v: number) => new ApiError(409, { code: 'STALE_STOCK_VERSION', stock_version: v })

describe('quantity entry', () => {
  it('parses commas, rejects blanks/negatives/garbage', () => {
    expect(parseEnteredQty('1,250.5')).toBe(1250.5)
    expect(parseEnteredQty('')).toBeNull()
    expect(parseEnteredQty('-1')).toBeNull()
    expect(parseEnteredQty('abc')).toBeNull()
    expect(qtyErrorText('')).toBe('Enter a quantity')
    expect(qtyErrorText('x')).toBe('Enter a valid quantity')
    expect(qtyErrorText('5')).toBeNull()
  })
  it('seeds physical from the last count, system from ledger', () => {
    const it = { current_stock: '10', physical_stock_qty: '8' }
    expect(seedQty(it, 'physical')).toBe(8)
    expect(seedQty(it, 'system')).toBe(10)
    expect(seedQty({ current_stock: '10' }, 'physical')).toBe(10)
  })
  it('composes reason and shows the live difference', () => {
    expect(composeReason('Damage', ' wet ')).toBe('Damage — wet')
    expect(composeReason('Sale', '')).toBe('Sale')
    expect(differenceText('Difference', 'hint', 8, 10, 'system', 'bag')).toEqual({ sign: -1, text: 'Difference: -2 BAG  (entered 8 − system 10)' })
    expect(differenceText('Variance', 'hint', null, 10, 'current', 'bag')).toEqual({ sign: 0, text: 'hint' })
  })
})

describe('labels', () => {
  it('formats display, last physical, history and approval', () => {
    expect(stockDisplayPrimary(1, 'bag')).toBe('1 bag')
    expect(stockDisplayPrimary(8, 'bag')).toBe('8 bags')
    expect(stockDisplayPrimary(12.5, 'kg')).toBe('12.5 kg')
    expect(lastPhysicalLabel({ physical_stock_qty: '8', physical_stock_difference_qty: '-2', unit: 'bag' })).toBe('Last physical: 8 BAG (-2 diff)')
    expect(historyLabel({ last_stock_updated_by: 'Ravi' })).toBe('History: last system edit by Ravi')
    expect(approvalNote('owner')).toContain('applies immediately')
    expect(approvalNote('staff')).toContain('owner is notified')
    expect(approvalNote(null)).toContain('sign in again')
    expect(itemIsFresh({ current_stock: 1, last_stock_updated_at: new Date().toISOString() })).toBe(true)
    expect(itemIsFresh({ current_stock: 1 })).toBe(false)
  })
})

describe('stock version retry', () => {
  it('refreshes the version on STALE and succeeds', async () => {
    const op = vi.fn().mockRejectedValueOnce(stale(7)).mockResolvedValueOnce('ok')
    await expect(runWithStockVersionRetry(op, 3, async () => 9)).resolves.toBe('ok')
    expect(op.mock.calls.map((c) => c[0])).toEqual([3, 9])
  })
  it('gives up with the stale conflict after 3 attempts; other errors pass through', async () => {
    const op = vi.fn().mockRejectedValue(stale(5))
    await expect(runWithStockVersionRetry(op, 1, async () => 2)).rejects.toMatchObject({ currentVersion: 5 })
    expect(op).toHaveBeenCalledTimes(3)
    await expect(runWithStockVersionRetry(() => Promise.reject(new ApiError(500, 'boom')), 1)).rejects.toBeInstanceOf(ApiError)
    expect(parseStaleConflict(new ApiError(409, { code: 'OTHER' }))).toBeNull()
    expect(stockVersionOf({ stock_version: '4' })).toBe(4)
  })
})

describe('opening stock validation', () => {
  it('requires a reason only when changing a locked value', () => {
    expect(validateOpening('', 0, false, '').qtyError).toBe('Enter a valid opening stock quantity')
    expect(validateOpening('5', 0, false, '')).toMatchObject({ qty: 5 })
    expect(validateOpening('5', 3, true, '').reasonError).toBe('Reason is required when updating locked opening stock')
    expect(validateOpening('5', 3, true, 'recount')).toMatchObject({ qty: 5 })
    expect(validateOpening('3', 3, true, '')).toMatchObject({ qty: 3 })
  })
})
