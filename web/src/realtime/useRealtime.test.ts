import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { applyRealtimeEvents, classifyRealtimeEventType, itemIdsFromRealtimePayload } from './useRealtime'

describe('realtime', () => {
  it('classifies event types like the Dart provider', () => {
    for (const t of ['stock.changed', 'stock.physical_counted', 'purchase.changed', 'catalog.changed', 'contacts.changed']) expect(classifyRealtimeEventType(t)).toBe('data')
    expect(classifyRealtimeEventType('notification.changed')).toBe('notifications')
    expect(classifyRealtimeEventType('ping')).toBe(null)
  })
  it('collects item ids', () => {
    expect([...itemIdsFromRealtimePayload({ item_id: 'a', item_ids: ['b', '', 'c'] })]).toEqual(['a', 'b', 'c'])
  })
  it('skips the initial batch and dedupes, then invalidates', () => {
    const qc = new QueryClient(); const spy = vi.spyOn(qc, 'invalidateQueries')
    const seen = new Set<string>()
    const ev = [{ type: 'stock.changed', created_at: '1', payload: {} }]
    expect(applyRealtimeEvents(qc, 'b', ev, seen, true)).toBe(false)
    expect(applyRealtimeEvents(qc, 'b', ev, seen, false)).toBe(false)
    expect(applyRealtimeEvents(qc, 'b', [{ type: 'catalog.changed', created_at: '2' }], seen, false)).toBe(true)
    expect(spy).toHaveBeenLastCalledWith()
    expect(applyRealtimeEvents(qc, 'b', [{ type: 'notification.changed', created_at: '3' }], seen, false)).toBe(true)
    expect(spy).toHaveBeenLastCalledWith({ queryKey: ['notifications', 'b'] })
  })
})
