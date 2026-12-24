import { beforeEach, describe, expect, it, vi } from 'vitest'

const rec = vi.fn()
vi.mock('./stockUpdate', () => ({ recordPhysicalCount: (...a: unknown[]) => rec(...a) }))
import { enqueueCount, flushCounts, readQueue } from './offlineCounts'

const c = (n: number) => ({ bid: 'b', itemId: `i${n}`, qty: n, note: '', key: `k${n}` })

describe('offline physical-count queue', () => {
  beforeEach(() => { localStorage.clear(); rec.mockReset() })
  it('replays in order with the original idempotency key and empties the queue', async () => {
    enqueueCount(c(1)); enqueueCount(c(2)); enqueueCount(c(2)) // same key twice = one entry
    rec.mockResolvedValue({})
    expect(await flushCounts()).toBe(2)
    expect(rec.mock.calls.map((x) => x[4])).toEqual(['k1', 'k2'])
    expect(readQueue()).toEqual([])
  })
  it('keeps entries while offline, drops permanently rejected ones', async () => {
    enqueueCount(c(1)); enqueueCount(c(2))
    rec.mockRejectedValueOnce(new TypeError('network'))
    expect(await flushCounts()).toBe(0)
    expect(readQueue()).toHaveLength(2)
    for (const status of [0, 401, 429, 503]) { rec.mockRejectedValueOnce({ status }); expect(await flushCounts()).toBe(0) } // 0 is what the app's own client gives when there is no network
    expect(readQueue()).toHaveLength(2)
    rec.mockRejectedValueOnce({ status: 422 }).mockResolvedValueOnce({})
    expect(await flushCounts()).toBe(1)
    expect(readQueue()).toEqual([])
  })
})
