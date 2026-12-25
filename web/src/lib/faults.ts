/** The app tells its own faults to App health (Settings, owner only). The server takes out everything a person typed. */
import { api, ApiError, bizPath } from '@/api/client'

declare const __APP_VERSION__: string
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'

const told = new Map<string, number>()
let shop: () => string | undefined = () => undefined
const AGAIN_MS = 10 * 60_000

export function tellFault(e: unknown) {
  if (e instanceof ApiError || (e instanceof DOMException && e.name === 'AbortError')) return // an answer of the server or a cancelled request, not a fault of the app
  const message = (e instanceof Error ? `${e.name}: ${e.message}` : typeof e === 'string' ? e : '').trim()
  const bid = shop()
  if (!message || !bid || !navigator.onLine || message.includes('ResizeObserver loop')) return // the browser's own harmless notice
  if (told.size >= 20 || Date.now() - (told.get(message) ?? -AGAIN_MS) < AGAIN_MS) return
  told.set(message, Date.now())
  const stack = e instanceof Error ? (e.stack ?? '') : ''
  void api(bizPath(bid, '/app-health'), { method: 'POST', body: { message: message.slice(0, 2000), stack: stack.slice(0, 8000), page: window.location.pathname.slice(0, 500), version: APP_VERSION } }).catch(() => undefined)
}

export function watchFaults(currentShop: () => string | undefined) {
  shop = currentShop
  window.addEventListener('error', (e) => { if (e.error) tellFault(e.error) }) // without .error it is a picture or a script of another site
  window.addEventListener('unhandledrejection', (e) => tellFault(e.reason))
}
export const forgetTold = () => told.clear() // tests
