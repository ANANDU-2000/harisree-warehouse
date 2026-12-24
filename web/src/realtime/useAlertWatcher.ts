/** App-wide live alerts: polls GET /agent/alerts while the app is open, and tells the user about each NEW low-stock or
 * stock/payment/delivery alert with a toast (and a system notification if allowed and the tab is hidden).
 * When the app is closed, the server's Web Push (Settings > Phone alerts) takes over. */
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { feedback } from '@/lib/feedback'
import { toast } from '@/ui'

export type LiveAlerts = {
  low_stock: { count: number; out_of_stock: number; items: { id: string; name: string; current_stock: number; reorder_level: number; unit: string | null; out: boolean }[] }
  notifications: { id: string; kind: string; title: string; body: string | null; priority: string | null; action_route: string | null }[]
}
export const ALERT_POLL_MS = 30_000
export const alertKeys = (a: LiveAlerts) => [
  ...a.low_stock.items.map((i) => `low:${i.id}:${i.out ? 'out' : 'low'}`),
  ...a.notifications.map((n) => `n:${n.id}`),
]

export function useLiveAlerts() {
  const bid = useBusinessId()
  return useQuery({
    queryKey: ['agent-alerts', bid],
    queryFn: ({ signal }) => api<LiveAlerts>(bizPath(bid, '/agent/alerts'), { signal }),
    enabled: !!bid,
    refetchInterval: ALERT_POLL_MS,
    refetchIntervalInBackground: false,
  })
}

export function useAlertWatcher() {
  const loc = useLocation()
  const here = useRef(loc.pathname)
  here.current = loc.pathname
  const { data } = useLiveAlerts()
  const seen = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!data) return
    const keys = alertKeys(data)
    if (seen.current === null) { seen.current = new Set(keys); return }
    const fresh = keys.filter((k) => !seen.current!.has(k))
    keys.forEach((k) => seen.current!.add(k))
    if (!fresh.length) return
    const lines = [
      ...data.low_stock.items.filter((i) => fresh.includes(`low:${i.id}:${i.out ? 'out' : 'low'}`)).map((i) => (i.out ? `${i.name} is out of stock` : `${i.name} is low (${i.current_stock} left)`)),
      ...data.notifications.filter((n) => fresh.includes(`n:${n.id}`)).map((n) => n.title),
    ]
    const msg = lines.length > 1 ? `${lines[0]} and ${lines.length - 1} more` : lines[0]
    if (document.visibilityState === 'hidden' && 'Notification' in window && Notification.permission === 'granted') {
      void navigator.serviceWorker?.ready.then((r) => r.showNotification('Harisree alert', { body: msg, icon: '/logo.webp', tag: 'hx-live-alert', data: { url: '/assistant' } }))
    } else if (here.current !== '/assistant') {
      feedback('alert')
      toast.info(msg ?? 'New alert')
    }
  }, [data])
}
