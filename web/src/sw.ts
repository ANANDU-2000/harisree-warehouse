/// Custom service worker (vite-plugin-pwa injectManifest): app-shell precache + Web Push.
import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { SHARED } from './lib/shared'

// Minimal worker typings (the app tsconfig uses the DOM lib, not WebWorker).
interface PushEv extends Event { data: { json(): unknown } | null; waitUntil(p: Promise<unknown>): void }
interface ClickEv extends Event { notification: { close(): void; data?: { url?: string } }; waitUntil(p: Promise<unknown>): void }
interface Waits extends Event { waitUntil(p: Promise<unknown>): void }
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
// The server's line is slow. Only what every page needs is fetched before a new version takes over;
// the other pages are kept when opened, and the rest is fetched quietly afterwards ('fill') for use offline.
const needed = (u: string) => /(^|\/)(index\.html|logo\.webp|registerSW\.js|manifest\.webmanifest)$/.test(u) || /assets\/index-[^/]+\.(js|css)$/.test(u) || /inter-latin-\d+-normal[^/]*\.woff2$/.test(u)
precacheAndRoute(manifest.filter((e) => needed(e.url)))
const PAGES = 'pages'
const pages = new Map(manifest.filter((e) => !needed(e.url)).map((e) => {
  const u = new URL(e.url, self.location.origin)
  return [u.pathname, e.revision ? `${u.href}?rev=${e.revision}` : u.href] as const
}))
/** "Hey Sri" and its engine: 15 MB, fetched only by a phone that switched it on, then kept until a new one comes. */
const EAR = /\.(wasm|onnx)$/
const stem = (u: string) => u.replace(/-[\w-]{8}\.(wasm|onnx)$/, '.$1')
const keep = async (path: string, key: string) => {
  const r = await self.fetch(path)
  // A file of an older version is gone from the server, which then answers with the start page: never keep that.
  if (r.ok && !r.headers.get('content-type')?.includes('text/html')) {
    const c = await caches.open(PAGES)
    await c.put(key, r.clone())
    if (EAR.test(path)) for (const old of await c.keys()) if (old.url !== key && stem(old.url) === stem(key)) await c.delete(old)
  }
  return r
}
registerRoute(({ url, sameOrigin }) => sameOrigin && (pages.has(url.pathname) || url.pathname.startsWith('/assets/')), async ({ url }) => {
  const key = pages.get(url.pathname) ?? url.href
  return (await caches.match(key)) ?? keep(url.pathname, key)
})
// Files that did not change are taken over from the version before.
sw.addEventListener('install', ((e: Waits) => e.waitUntil((async () => {
  const c = await caches.open(PAGES)
  for (const key of pages.values()) { const had = await caches.match(key); if (had && !(await c.match(key))) await c.put(key, had) }
})())) as (e: never) => void)
sw.addEventListener('message', ((e: Waits & { data?: unknown }) => {
  if (e.data !== 'fill') return
  e.waitUntil((async () => {
    const c = await caches.open(PAGES)
    for (const [path, key] of pages) if (!(await c.match(key))) await keep(path, key).catch(() => null)
    const now = new Set(pages.values())
    for (const r of await c.keys()) if (!now.has(r.url) && !EAR.test(r.url)) await c.delete(r)
  })())
}) as (e: never) => void)
// Share → Harisree from another app (a photo, a PDF, or what ChatGPT wrote): kept on the phone until the page reads it. It never goes to a server from here.
registerRoute(({ url, sameOrigin }) => sameOrigin && url.pathname === '/share', async ({ request }) => {
  const f = await request.formData()
  await caches.delete(SHARED)
  const c = await caches.open(SHARED)
  const files = f.getAll('files').filter((x): x is File => x instanceof File && x.size > 0).slice(0, 4)
  await Promise.all(files.map((x, i) => c.put(`/shared/${i}`, new Response(x, { headers: { 'content-type': x.type } }))))
  await c.put('/shared/text', new Response([f.get('title'), f.get('text'), f.get('url')].filter((x) => typeof x === 'string' && x).join('\n')))
  await c.put('/shared/at', new Response(String(Date.now())))
  return Response.redirect('/purchase/scan-draft?shared=1', 303)
}, 'POST')
// SPA navigation fallback; API and health stay network-only.
// In `npm run dev` nothing is precached, so there is no shell to fall back to.
if (manifest.some((e) => e.url === 'index.html' || e.url === '/index.html')) {
  registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/v1\//, /^\/health/, /^\/public\//, /^\/mcp/, /^\/oauth\//, /^\/\.well-known\//, /^\/download\//] }))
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
