import { Navigate, Outlet, useLocation } from 'react-router'
import { canViewUsers, isStaffRole } from '@/auth/permissions'
import { isPublicPath, resolveRedirect } from '@/auth/routeAccess'
import { resolvePostAuthPath, saveIntendedProtectedRoute } from '@/auth/intendedRoute'
import { useSession } from '@/auth/session'
import { SkeletonList } from '@/ui'

/** Applies app_router.dart redirect rules to every navigation. */
export function RouteGuard() {
  const { pathname: loc, search } = useLocation()
  const { status, business, profile, permissions } = useSession()
  const pub = isPublicPath(loc)
  if (status === 'restoring') {
    // Restore in flight: keep public pages (splash/login) on screen; never flash login on protected ones.
    if (pub) return <Outlet />
    return (
      <div className="mx-auto max-w-md p-6">
        <SkeletonList rows={4} />
      </div>
    )
  }
  const signedIn = status === 'signedIn'
  const isStaff = business ? isStaffRole(business.role, profile?.is_super_admin) : true
  // Remember the deep link so sign-in / idle auth bounce can return to it.
  if (!pub) saveIntendedProtectedRoute(loc + search)
  // Server not answering but the sign-in is still saved: wait on the splash (it retries), never the password page.
  if (status === 'unreachable' && !pub) return <Navigate to="/splash" replace />
  if (signedIn && (loc === '/splash' || loc === '/login')) {
    return <Navigate to={resolvePostAuthPath(isStaff)} replace />
  }
  const target = resolveRedirect(loc, {
    signedIn,
    isStaff,
    canManageUsers: business ? canViewUsers(business.role, profile?.is_super_admin) : false,
    canPurchaseEdit: permissions.purchase_edit,
  })
  if (target && target !== loc) return <Navigate to={target} replace />
  return <Outlet />
}
