/// Custom service worker (vite-plugin-pwa injectManifest): app-shell precache + Web Push.
import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'

// Minimal worker typings (the app tsconfig uses the DOM lib, not WebWorker).
interface PushEv extends Event { data: { json(): unknown } | null; waitUntil(p: Promise<unknown>): void }
interface ClickEv extends Event { notification: { close(): void; data?: { url?: string } }; waitUntil(p: Promise<unknown>): void }
interface WinClient { url: string; focus(): Promise<unknown>; navigate?(url: string): Promise<unknown> }
interface Sw {
  __WB_MANIFEST?: { url: string; revision: string | null }[]
  registration: { showNotification(title: string, o?: Record<string, unknown>): Promise<void> }
  clients: { matchAll(o: { type: 'window'; includeUncontrolled: boolean }): Promise<WinClient[]>; openWindow(url: string): Promise<unknown> }
  skipWaiting(): Promise<void>
  addEventListener(t: string, fn: (e: never) => void): void
}
const sw = self as unknown as Sw

void sw.skipWaiting()
clientsClaim()
cleanupOutdatedCaches()
const manifest = (self as unknown as Sw).__WB_MANIFEST ?? [] // undefined in dev
precacheAndRoute(manifest)
// SPA navigation fallback; API and health stay network-only.
// In `npm run dev` nothing is precached, so there is no shell to fall back to.
if (manifest.some((e) => e.url === 'index.html' || e.url === '/index.html')) {
  registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/v1\//, /^\/health/, /^\/public\//, /^\/mcp/, /^\/oauth\//, /^\/\.well-known\//] }))
}

sw.addEventListener('push', ((e: PushEv) => {
  let d: { title?: string; body?: string; url?: string } = {}
  try { d = (e.data?.json() as typeof d) ?? {} } catch { /* plain text push */ }
  e.waitUntil(sw.registration.showNotification(d.title || 'Harisree Warehouse', {
    body: d.body ?? '', icon: '/logo.webp', badge: '/logo.webp', tag: d.url || 'hx', data: { url: d.url || '/notifications' },
  }))
}) as (e: never) => void)

sw.addEventListener('notificationclick', ((e: ClickEv) => {
  e.notification.close()
  const url = e.notification.data?.url || '/notifications'
  e.waitUntil((async () => {
    const wins = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const open = wins[0]
    if (open) { await open.focus(); if (open.navigate) await open.navigate(url); return }
    await sw.clients.openWindow(url)
  })())
}) as (e: never) => void)
