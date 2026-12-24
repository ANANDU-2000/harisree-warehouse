import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import {
  parseEnteredQty, parseStaleConflict, runWithStockVersionRetry, stockVersionOf, validateOpening,
} from './stockUpdate'
import { gapText, inHandSource } from './ItemStockCard'

const stale = (v: number) => new ApiError(409, { code: 'STALE_STOCK_VERSION', stock_version: v })

describe('quantity entry', () => {
  it('parses commas, rejects blanks/negatives/garbage', () => {
    expect(parseEnteredQty('1,250.5')).toBe(1250.5)
    expect(parseEnteredQty('')).toBeNull()
    expect(parseEnteredQty('-1')).toBeNull()
    expect(parseEnteredQty('abc')).toBeNull()
  })
})

describe('item card wording', () => {
  it('says what a count means', () => {
    expect(gapText(50, 47, 'BAG').text).toBe('3 BAG sold or missing')
    expect(gapText(47, 67, 'BAG').text).toBe('20 BAG extra')
    expect(gapText(50, 50, 'BAG').text).toBe('No change')
  })
  it('explains where in hand comes from', () => {
    const now = new Date('2026-12-24T12:00:00Z')
    const counted = { physical_stock_counted_at: '2026-12-24T10:00:00Z', physical_stock_qty: '47', physical_stock_counted_by: 'Ravi' }
    expect(inHandSource({ ...counted, in_hand: '67' }, 'BAG', now)).toBe('Checked 47 by Ravi, 2h ago, +20 received since')
    expect(inHandSource({ ...counted, in_hand: '47' }, 'BAG', now)).toBe('Checked 47 by Ravi, 2h ago')
    expect(inHandSource({ current_stock: '5' }, 'BAG', now)).toContain('Not checked yet')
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
