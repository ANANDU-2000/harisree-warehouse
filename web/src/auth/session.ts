/**
 * Session store. Ported from redesign-v2 core/auth/session_notifier.dart:
 * restore / login / logout, empty-workspace guard, staff login/logout activity log,
 * one-time workspace bootstrap per business (workspace_bootstrap_flag.dart).
 */
import { create } from 'zustand'
import { api, ApiError, bizPath, setAuthLostHandler } from '@/api/client'
import type { BusinessBrief, Schema, TokenPair } from '@/api/types'
import { effectivePermissions, hasOwnerDashboard, isOwnerLike, isStaffRole, type Permissions } from './permissions'
import { tokenStore } from './tokens'

type Profile = Schema<'app__routers__me__UserProfileOut'>

export type SessionStatus = 'restoring' | 'signedOut' | 'signedIn' | 'unreachable'

export interface SessionState {
  status: SessionStatus
  /** Set when the last sign-out was caused by an expired session (splash -> ?notice=session_expired). */
  expired: boolean
  profile: Profile | null
  businesses: BusinessBrief[]
  business: BusinessBrief | null
  permissions: Permissions
  restore: (timeoutMs?: number) => Promise<void>
  signIn: (email: string, password: string) => Promise<void>
  signOut: (opts?: { expired?: boolean }) => void
}

export class NoWorkspaceError extends Error {
  constructor() {
    super('No warehouse workspace is linked to this account. Ask your owner to invite you.')
  }
}

const NONE = effectivePermissions('staff', null)
const signedOutState = { profile: null, businesses: [], business: null, permissions: NONE }

async function loadSession(): Promise<Pick<SessionState, 'profile' | 'businesses' | 'business' | 'permissions'>> {
  const [profile, businesses] = await Promise.all([
    api<Profile>('/v1/me/profile'),
    api<BusinessBrief[]>('/v1/me/businesses'),
  ])
  // Never keep a session with zero businesses (primaryBusiness would be undefined).
  if (businesses.length === 0) throw new NoWorkspaceError()
  const business = businesses[0]!
  return {
    profile,
    businesses,
    business,
    permissions: effectivePermissions(business.role, business.permissions, profile.is_super_admin),
  }
}

const isStaffSession = (s: Pick<SessionState, 'business' | 'profile'>) =>
  s.business ? isStaffRole(s.business.role, s.profile?.is_super_admin) : false

function logStaffActivity(businessId: string, actionType: 'STAFF_LOGIN' | 'STAFF_LOGOUT') {
  void api(bizPath(businessId, '/activity-log'), { method: 'POST', body: { action_type: actionType } }).catch(() => {})
}

const bootKey = (bid: string) => `hx.workspace_bootstrapped_${bid}`
function scheduleWorkspaceBootstrap(businessId: string) {
  if (!businessId || localStorage.getItem(bootKey(businessId)) === '1') return
  setTimeout(() => {
    void api('/v1/me/bootstrap-workspace', { method: 'POST' })
      .then(() => localStorage.setItem(bootKey(businessId), '1'))
      .catch(() => {})
  }, 0)
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new ApiError(0, null)), ms)
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    )
  })
}

export const useSession = create<SessionState>((set, get) => ({
  status: 'restoring',
  expired: false,
  ...signedOutState,

  async restore(timeoutMs = 8000) {
    if (!tokenStore.refresh()) return set({ status: 'signedOut', ...signedOutState })
    set({ status: 'restoring' })
    try {
      const loaded = await withTimeout(loadSession(), timeoutMs)
      set({ ...loaded, status: 'signedIn', expired: false })
      scheduleWorkspaceBootstrap(loaded.business!.id)
    } catch (e) {
      // Keep the sign-in unless the server really refused it: a restart, an update or a dropped network must not ask for the password again.
      const refused = e instanceof NoWorkspaceError || (e instanceof ApiError && (e.status === 401 || e.status === 403))
      if (!refused) return set({ status: 'unreachable' })
      if (tokenStore.refresh()) tokenStore.clear()
      set({ status: 'signedOut', ...signedOutState, expired: e instanceof ApiError && e.status === 401 })
    }
  },

  async signIn(email, password) {
    tokenStore.clear()
    const t = await api<TokenPair>('/v1/auth/login', { method: 'POST', body: { email, password }, anonymous: true })
    tokenStore.set(t.access_token, t.refresh_token)
    let loaded
    try {
      loaded = await loadSession()
    } catch (e) {
      tokenStore.clear()
      set({ status: 'signedOut', ...signedOutState })
      throw e
    }
    set({ ...loaded, status: 'signedIn', expired: false })
    if (isStaffSession(loaded)) logStaffActivity(loaded.business!.id, 'STAFF_LOGIN')
    scheduleWorkspaceBootstrap(loaded.business!.id)
  },

  signOut(opts) {
    const prev = get()
    if (prev.status === 'signedIn' && prev.business && isStaffSession(prev) && !opts?.expired) {
      logStaffActivity(prev.business.id, 'STAFF_LOGOUT')
    }
    tokenStore.clear()
    set({ status: 'signedOut', ...signedOutState, expired: !!opts?.expired })
  },
}))

setAuthLostHandler(() => useSession.getState().signOut({ expired: true }))

/** Convenience selectors */
export const useBusinessId = () => useSession((s) => s.business?.id ?? '')
export const usePermission = (key: keyof Permissions) => useSession((s) => s.permissions[key])
export const useIsStaff = () =>
  useSession((s) => (s.business ? isStaffRole(s.business.role, s.profile?.is_super_admin) : true))
export const useHasOwnerDashboard = () =>
  useSession((s) => (s.business ? hasOwnerDashboard(s.business.role, s.profile?.is_super_admin) : false))
export const useIsOwnerLike = () =>
  useSession((s) => (s.business ? isOwnerLike(s.business.role, s.profile?.is_super_admin) : false))
