/** Port of realtime_events_provider.dart: poll GET /realtime/recent every 10s (foreground) and refresh what other people changed. */
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'

type Ev = { type?: string; created_at?: string; payload?: unknown }
/** What an event touches. Any data change can move numbers on every screen (a count changes Home, Low, Reports...), so there is one kind. */
export const classifyRealtimeEventType = (type: string): 'notifications' | 'data' | null =>
  type === 'notification.changed' ? 'notifications' : /^(stock|purchase|catalog|contacts)\./.test(type) ? 'data' : null
export function itemIdsFromRealtimePayload(payload: unknown): Set<string> {
  const out = new Set<string>()
  if (!payload || typeof payload !== 'object') return out
  const p = payload as Record<string, unknown>
  if (typeof p.item_id === 'string' && p.item_id) out.add(p.item_id)
  if (Array.isArray(p.item_ids)) for (const v of p.item_ids) if (typeof v === 'string' && v) out.add(v)
  return out
}
export function applyRealtimeEvents(qc: QueryClient, bid: string, events: Ev[], seen: Set<string>, initial: boolean) {
  let notifications = false, data = false
  for (const e of events) {
    const key = `${e.type}:${e.created_at}:${JSON.stringify(e.payload ?? '')}`
    const isNew = !seen.has(key); seen.add(key)
    if (!isNew || initial) continue
    const kind = classifyRealtimeEventType(e.type ?? '')
    data ||= kind === 'data'; notifications ||= kind === 'notifications'
  }
  if (data) void qc.invalidateQueries()
  else if (notifications) void qc.invalidateQueries({ queryKey: ['notifications', bid] })
  if (notifications) setTimeout(() => void qc.invalidateQueries({ queryKey: ['agent-alerts', bid] }), 1200) // the event can be faster than the saving of the alert
  return data || notifications
}
export function useRealtime(intervalMs = 10_000) {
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
