/** Ported from redesign-v2 core/router/intended_route.dart + post_auth_route.dart. */
const KEY = 'hexa_intended_protected_route'
/** The question of an AI tool (/connect/allow) belongs to the window that tool opened: ChatGPT finishes the sign-in only there.
 * In storage shared by all windows, another Harisree window took it over and ChatGPT said "Missing OAuth callback data". */
const ASK = 'hx.connect.ask'
const ASK_FOR = 30 * 60_000
const isAsk = (loc: string) => loc.split('?')[0] === '/connect/allow'
function ask(): { loc: string; at: number } | null {
  try { const v = JSON.parse(sessionStorage.getItem(ASK) ?? 'null') as { loc: string; at: number } | null; return v?.loc ? v : null } catch { return null }
}
/** This question was opened long ago (a tab brought back later): the AI tool has forgotten it. */
export const askIsOld = (loc: string) => { const a = ask(); return a?.loc === loc && Date.now() - a.at > ASK_FOR }

export function isRestorableProtectedPath(loc: string): boolean {
  const path = loc.trim()
  if (!path || path === '/') return false
  if (
    ['/splash', '/login', '/signup', '/get-started'].includes(path) ||
    path.startsWith('/forgot-password') ||
    path.startsWith('/reset-password') ||
    path.startsWith('/scan/') ||
    path.startsWith('/item/')
  )
    return false
  return path.startsWith('/')
}

export function saveIntendedProtectedRoute(location: string) {
  const loc = location.trim()
  if (!isRestorableProtectedPath(loc.split('?')[0]!)) return
  if (isAsk(loc)) {
    if (ask()?.loc !== loc) sessionStorage.setItem(ASK, JSON.stringify({ loc, at: Date.now() }))
    return
  }
  sessionStorage.removeItem(ASK)
  if (loc.length <= 6000) localStorage.setItem(KEY, loc) // a cut address would open a broken page
}

/** An answered page (Allow for an AI tool) must not come back at the next sign-in. */
export const forgetIntendedRoute = () => sessionStorage.removeItem(ASK)

/**
 * Read without clearing: render may run twice (StrictMode), and every signed-in protected
 * navigation re-saves the key anyway (app_router.dart), so a one-shot clear changes nothing.
 */
export function peekIntendedProtectedRoute(): string | null {
  const a = ask()
  if (a && Date.now() - a.at <= ASK_FOR) return a.loc
  const raw = localStorage.getItem(KEY)?.trim()
  if (!raw || isAsk(raw) || !isRestorableProtectedPath(raw.split('?')[0]!)) {
    localStorage.removeItem(KEY)
    return null
  }
  return raw
}

const STAFF_KEEP_EXACT = [
  '/connect/allow',
  '/purchase/new', '/reports', '/settings', '/notifications', '/catalog/quick-add',
  '/catalog/quick-add-from-scan', '/catalog/missing-codes', '/catalog/taxonomy',
]
const STAFF_KEEP_PREFIX = [
  '/purchase/edit/', '/purchase/detail/', '/reports/', '/settings/', '/barcode/', '/staff',
  '/operations/', '/catalog/item/',
]

/** resolvePostAuthPath: stored deep link if any, else role home. */
export function resolvePostAuthPath(isStaff: boolean): string {
  const home = isStaff ? '/staff/home' : '/home'
  const intended = peekIntendedProtectedRoute()
  if (!intended) return home
  const p = intended.split('?')[0]!
  if (isStaff) {
    if (p === '/home' || p.startsWith('/home/')) return '/staff/home'
    if (p === '/stock') return '/staff/stock'
    if (p === '/search') return '/staff/search'
    if (p === '/purchase') return '/staff/deliveries'
    if (STAFF_KEEP_EXACT.includes(p) || STAFF_KEEP_PREFIX.some((x) => p.startsWith(x))) return intended
    if (p.startsWith('/purchase')) return '/staff/deliveries'
    return home
  }
  if (p.startsWith('/staff')) return '/home'
  return intended
}
