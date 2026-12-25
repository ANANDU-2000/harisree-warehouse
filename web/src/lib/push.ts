/** Web Push opt-in. Needs HTTPS (or localhost), a registered service worker, and a server with VAPID keys. */
import { api } from '@/api/client'
import { inDesktopApp } from './desktopApp'

export const pushSupported = () => !inDesktopApp() && typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

const b64ToBytes = (s: string) => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4)
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), 4000))])
  if (!reg) throw new Error('Phone alerts are not ready yet. Reload the page once (Ctrl+F5) and try again. If it still fails, this browser may block background workers.')
  return reg
}

export async function currentPushEndpoint(): Promise<string | null> {
  if (!pushSupported()) return null
  try { return (await (await registration()).pushManager.getSubscription())?.endpoint ?? null } catch { return null }
}

export async function enablePush(businessId: string): Promise<void> {
  if (!pushSupported()) throw new Error('This browser does not support push alerts. On iPhone, add the app to the Home Screen first.')
  const key = (await api<{ public_key: string | null }>(`/v1/push/public-key?business_id=${businessId}`)).public_key
  if (!key) throw new Error('Push alerts are not switched on for this server yet.')
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked. Allow them in the browser settings.')
  const reg = await registration()
  let old = await reg.pushManager.getSubscription()
  const was = old?.options.applicationServerKey, now = b64ToBytes(key)
  if (old && was && String(new Uint8Array(was)) !== String(now)) { await old.unsubscribe(); old = null } // made with a key the server no longer has
  const sub = old ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: now }))
  const j = sub.toJSON()
  await api('/v1/push/subscribe', { method: 'POST', body: { business_id: businessId, endpoint: sub.endpoint, keys: { p256dh: j.keys?.p256dh, auth: j.keys?.auth } } })
}

export async function disablePush(): Promise<void> {
  if (!pushSupported()) return
  const sub = await (await registration()).pushManager.getSubscription()
  if (!sub) return
  await api('/v1/push/subscribe', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => undefined)
  await sub.unsubscribe()
}
