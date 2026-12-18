/**
 * Mirrors backend ROLE_DEFAULTS (backend/app/services/permissions.py) and
 * flutter session_permissions.dart / dashboard_role.dart. The backend still enforces (403);
 * this only decides what the UI shows.
 */
export const PERMISSION_KEYS = [
  'stock_edit',
  'purchase_create',
  'purchase_edit',
  'barcode_print',
  'reports_access',
  'export_access',
  'user_manage',
  'delete_access',
  'analytics_access',
] as const
export type PermissionKey = (typeof PERMISSION_KEYS)[number]
export type Permissions = Record<PermissionKey, boolean>
export type Role = 'owner' | 'admin' | 'manager' | 'staff' | 'super_admin' | string

const all = (v: boolean) => Object.fromEntries(PERMISSION_KEYS.map((k) => [k, v])) as Permissions

const MANAGER: Permissions = {
  ...all(true),
  user_manage: false,
  delete_access: false,
}
const STAFF: Permissions = {
  ...all(false),
  stock_edit: true,
  purchase_create: true,
  barcode_print: true,
}

export function roleDefaults(role: Role): Permissions {
  const r = role.toLowerCase()
  if (r === 'owner' || r === 'admin' || r === 'super_admin') return all(true)
  if (r === 'manager') return { ...MANAGER }
  return { ...STAFF }
}

export function effectivePermissions(
  role: Role,
  fromApi: Partial<Record<string, boolean>> | null | undefined,
  isSuperAdmin = false,
): Permissions {
  if (isSuperAdmin) return all(true)
  const base = roleDefaults(role)
  if (fromApi) {
    for (const k of PERMISSION_KEYS) {
      const v = fromApi[k]
      if (typeof v === 'boolean') base[k] = v
    }
  }
  return base
}

const r = (role: Role) => role.toLowerCase()
/** dashboard_role.dart sessionHasOwnerDashboard */
export const hasOwnerDashboard = (role: Role, superAdmin = false) =>
  superAdmin || ['owner', 'admin', 'manager', 'super_admin'].includes(r(role))
/** dashboard_role.dart sessionCanSeeFinancialMoney: rates, profit, totals. */
export const canSeeMoney = (role: Role, superAdmin = false) =>
  superAdmin || ['owner', 'admin', 'super_admin'].includes(r(role))
export const isStaffRole = (role: Role, superAdmin = false) => !hasOwnerDashboard(role, superAdmin)

export function roleLabel(role: Role, superAdmin = false): string {
  if (superAdmin) return 'Admin'
  switch (r(role)) {
    case 'owner':
      return 'Owner'
    case 'admin':
    case 'super_admin':
      return 'Admin'
    case 'manager':
      return 'Manager'
    case '':
      return 'Staff'
    default:
      return role.charAt(0).toUpperCase() + role.slice(1)
  }
}
/** redesign dashboard_role.dart sessionCanViewTradeReports: staff must not even request trade reports. */
export const canViewTradeReports = (role: Role, superAdmin = false) => hasOwnerDashboard(role, superAdmin)
/** redesign session_permissions.dart sessionIsOwnerLike: owner-only server actions (duplicate review, bulk archive). */
export const isOwnerLike = (role: Role, superAdmin = false) => canSeeMoney(role, superAdmin)
/** post_auth_route.dart sessionCanManageUsers: owner/admin/manager/super admin may open the user list (role, not the user_manage key). */
export const canViewUsers = (role: Role, superAdmin = false) =>
  superAdmin || ['owner', 'admin', 'manager'].includes(r(role))
