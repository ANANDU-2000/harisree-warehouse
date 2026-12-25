/** Ported from source/redesign-v2 flutter_app/lib/core/router/app_router.dart (_isStaffAllowedRoute etc.). */

export const PUBLIC_PATHS = ['/splash', '/login', '/forgot-password', '/reset-password', '/get-app']
export function isPublicPath(loc: string): boolean {
  return PUBLIC_PATHS.includes(loc) || loc.startsWith('/scan/') || loc.startsWith('/item/')
}

const OWNER_SHELL_TABS = ['/home', '/stock', '/reports', '/purchase', '/search']
export function isOwnerShellTab(loc: string): boolean {
  return OWNER_SHELL_TABS.includes(loc)
}

export function isStaffAllowedRoute(loc: string): boolean {
  if (loc.startsWith('/staff')) return true
  if (loc === '/purchase/new' || loc === '/purchase/scan-draft' || // staff get only the new items of a photo, never a price
    loc.startsWith('/purchase/edit/') || loc.startsWith('/purchase/detail/')) return true
  // Staff only get the settings hub, the guide, their AI minutes and what the app learned; users, backup, business, credentials stay owner-side.
  if (['/connect/allow', '/settings', '/settings/help', '/settings/ai-usage', '/settings/learning', '/settings/about'].includes(loc)) return true
  if (loc === '/notifications' || loc === '/assistant') return true // the server keeps money out of staff answers
  if (loc.startsWith('/barcode/')) return true
  if (
    loc === '/catalog/missing-codes' ||
    loc === '/catalog/taxonomy' ||
    loc === '/catalog/new-category' ||
    (loc.startsWith('/catalog/category/') && (loc.endsWith('/new-subcategory') || loc.includes('/type/'))) ||
    loc === '/stock/missing-barcodes' ||
    loc === '/catalog/quick-add' ||
    loc === '/catalog/quick-add-from-scan' ||
    loc.startsWith('/catalog/item/')
  )
    return true
  if (loc.startsWith('/operations/')) return true
  if (loc.startsWith('/stock/intelligence/') || (loc.startsWith('/stock/') && loc.endsWith('/history'))) return true
  return false
}

export function staffRedirectForBlockedRoute(loc: string): string {
  if (loc.startsWith('/purchase') && loc !== '/purchase/new' && !loc.startsWith('/purchase/edit/'))
    return '/staff/deliveries'
  if (loc.startsWith('/stock')) return '/staff/stock'
  if (loc.startsWith('/search')) return '/staff/search'
  return '/staff/home'
}

export interface AccessContext {
  signedIn: boolean
  isStaff: boolean
  canManageUsers: boolean
  canPurchaseEdit: boolean
}

/** Returns a redirect target, or null to allow. Mirrors the GoRouter redirect() order. */
export function resolveRedirect(loc: string, ctx: AccessContext): string | null {
  const pub = isPublicPath(loc)
  if (!ctx.signedIn) return pub ? null : '/login'
  if (loc === '/reset-password' || loc === '/forgot-password' || loc === '/get-app') return null
  if (loc.startsWith('/settings/users') && !ctx.canManageUsers) return '/settings'
  if (ctx.isStaff && loc === '/stock/opening-setup') return '/staff/stock'
  // /purchase/edit/:id without purchase_edit -> read-only detail (redesign D5).
  const edit = loc.match(/^\/purchase\/edit\/([^/]+)$/)
  if (edit && !ctx.canPurchaseEdit) return `/purchase/detail/${edit[1]}`
  if (ctx.isStaff) {
    if (loc.startsWith('/purchase/receive/')) return `/staff${loc.slice('/purchase'.length)}`
    if (isStaffAllowedRoute(loc)) return null
    if (isOwnerShellTab(loc)) {
      if (loc === '/stock') return '/staff/stock'
      if (loc === '/search') return '/staff/search'
      return '/staff/home'
    }
    if (!pub) return staffRedirectForBlockedRoute(loc)
  } else if (loc.startsWith('/staff/receive/')) {
    return `/purchase${loc.slice('/staff'.length)}`
  } else if (loc.startsWith('/staff')) {
    return '/home'
  }
  if (pub && (loc === '/splash' || loc === '/login')) return ctx.isStaff ? '/staff/home' : '/home'
  return null
}
