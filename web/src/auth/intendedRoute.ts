/** Ported from redesign-v2 core/router/intended_route.dart + post_auth_route.dart. */
const KEY = 'hexa_intended_protected_route'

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
  if (loc.length <= 6000) localStorage.setItem(KEY, loc) // a cut address would open a broken page
}

/** An answered page (Allow for an AI tool) must not come back at the next sign-in. */
export const forgetIntendedRoute = () => localStorage.removeItem(KEY)

/**
 * Read without clearing: render may run twice (StrictMode), and every signed-in protected
 * navigation re-saves the key anyway (app_router.dart), so a one-shot clear changes nothing.
 */
export function peekIntendedProtectedRoute(): string | null {
  const raw = localStorage.getItem(KEY)?.trim()
  if (!raw || !isRestorableProtectedPath(raw.split('?')[0]!)) {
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
