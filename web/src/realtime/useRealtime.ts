/** Port of realtime_events_provider.dart: poll GET /realtime/recent every 25s (foreground) and invalidate affected data. */
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'

type Ev = { type?: string; created_at?: string; payload?: unknown }
export function classifyRealtimeEventType(type: string) {
  return { notifications: type === 'notification.changed', warehouse: type === 'stock.changed' || type === 'stock.activity_changed' || type === 'purchase.changed', delivery: type === 'purchase.changed', catalog: type === 'catalog.changed', contacts: type === 'contacts.changed' }
}
export function itemIdsFromRealtimePayload(payload: unknown): Set<string> {
  const out = new Set<string>()
  if (!payload || typeof payload !== 'object') return out
  const p = payload as Record<string, unknown>
  if (typeof p.item_id === 'string' && p.item_id) out.add(p.item_id)
  if (Array.isArray(p.item_ids)) for (const v of p.item_ids) if (typeof v === 'string' && v) out.add(v)
  return out
}
export function applyRealtimeEvents(qc: QueryClient, bid: string, events: Ev[], seen: Set<string>, initial: boolean) {
  let n = false, w = false, d = false, c = false, k = false
  for (const e of events) {
    const key = `${e.type}:${e.created_at}:${JSON.stringify(e.payload ?? '')}`
    const isNew = !seen.has(key); seen.add(key)
    if (!isNew || initial) continue
    const t = classifyRealtimeEventType(e.type ?? '')
    n ||= t.notifications; w ||= t.warehouse; d ||= t.delivery; c ||= t.catalog; k ||= t.contacts
  }
  const inv = (root: string) => void qc.invalidateQueries({ queryKey: [root, bid] })
  if (n) inv('notifications')
  if (w) { inv('stock'); inv('home'); inv('staff'); inv('trade-purchases'); inv('purchases') }
  if (d) { inv('trade-purchases'); inv('staff') }
  if (c) { inv('catalog'); inv('catalog-items') }
  if (k) inv('contacts')
  return n || w || d || c || k
}
export function useRealtime(intervalMs = 25_000) {
  const bid = useBusinessId()
  const qc = useQueryClient()
  useEffect(() => {
    if (!bid) return
    const seen = new Set<string>()
    let initial = true, stop = false, busy = false, backoff = 0
    const poll = async () => {
      if (stop || busy || document.visibilityState !== 'visible') return
      busy = true
      try {
        const rows = await api<Ev[]>(bizPath(bid, '/realtime/recent'), { query: { limit: 40 } })
        applyRealtimeEvents(qc, bid, rows, seen, initial); initial = false; backoff = 0
      } catch { backoff = Math.min(backoff + 1, 3) } finally { busy = false }
    }
    void poll()
    const t = window.setInterval(() => { if (backoff === 0 || Math.random() < 1 / (backoff + 1)) void poll() }, intervalMs)
    const onVis = () => { if (document.visibilityState === 'visible') void poll() }
    document.addEventListener('visibilitychange', onVis)
    return () => { stop = true; window.clearInterval(t); document.removeEventListener('visibilitychange', onVis) }
  }, [bid, qc, intervalMs])
}
