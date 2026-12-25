/** App-wide live alerts: polls GET /agent/alerts while the app is open, and tells the user about each NEW low-stock or
 * stock/payment/delivery alert with a toast (and a system notification if allowed and the tab is hidden).
 * When the app is closed, the server's Web Push (Settings > Phone alerts) takes over. */
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { inDesktopApp, tellDesktop } from '@/lib/desktopApp'
import { feedback } from '@/lib/feedback'
import { toast } from '@/ui'
import { speakAlerts, type Say } from './speakAlerts'

export type LiveAlerts = {
  low_stock: { count: number; out_of_stock: number; items: { id: string; name: string; current_stock: number; reorder_level: number; unit: string | null; out: boolean }[] }
  notifications: { id: string; kind: string; title: string; body: string | null; priority: string | null; action_route: string | null; related_item_id: string | null; say: Say | null }[]
}
export const ALERT_POLL_MS = 30_000
export const alertKeys = (a: LiveAlerts) => [
  ...a.low_stock.items.map((i) => `low:${i.id}:${i.out ? 'out' : 'low'}`),
  ...a.notifications.map((n) => `n:${n.id}`),
]

/** What is new, one line for one item: a finished item is in both lists, and its count is one more alert. A person's message always counts. */
export function freshAlerts(data: LiveAlerts, seen: Set<string>) {
  const keys = alertKeys(data), told = new Set<string>(), lines: string[] = [], says: Say[] = [], spoken = new Set<string>()
  for (const i of data.low_stock.items) {
    if (seen.has(`low:${i.id}:${i.out ? 'out' : 'low'}`)) continue
    told.add(i.id)
    lines.push(i.out ? `${i.name} is out of stock` : `${i.name} is low (${i.current_stock} left)`)
  }
  for (const n of data.notifications) {
    if (seen.has(`n:${n.id}`)) continue
    const item = n.kind === 'staff_message' ? null : n.related_item_id
    if (n.say && !(item && spoken.has(item))) { says.push(n.say); if (item) spoken.add(item) }
    if (item && told.has(item)) continue
    if (item) told.add(item)
    lines.push(n.title)
  }
  return { keys, lines, says }
}

export function useLiveAlerts() {
  const bid = useBusinessId()
  return useQuery({
    queryKey: ['agent-alerts', bid],
    queryFn: ({ signal }) => api<LiveAlerts>(bizPath(bid, '/agent/alerts'), { signal }),
    enabled: !!bid,
    refetchInterval: ALERT_POLL_MS,
    refetchIntervalInBackground: inDesktopApp() /* no Web Push there */,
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
    if (seen.current === null) { seen.current = new Set(alertKeys(data)); return }
    const { keys, lines, says } = freshAlerts(data, seen.current)
    keys.forEach((k) => seen.current!.add(k))
    if (!lines.length) return
    speakAlerts(says)
    const msg = lines.length > 1 ? `${lines[0]} and ${lines.length - 1} more` : lines[0]
    if (inDesktopApp() && !document.hasFocus()) tellDesktop('Harisree', msg ?? 'New alert', '/notifications')
    else if (document.visibilityState === 'hidden' && 'Notification' in window && Notification.permission === 'granted') {
      void navigator.serviceWorker?.ready.then((r) => r.showNotification('Harisree alert', { body: msg, icon: '/logo.webp', tag: 'hx-live-alert', data: { url: '/assistant' } }))
    } else if (here.current !== '/assistant') {
      feedback('alert')
      toast.info(msg ?? 'New alert')
    }
  }, [data])
}
