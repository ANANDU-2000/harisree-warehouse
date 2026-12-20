import { useAlertWatcher } from '@/realtime/useAlertWatcher'
import { useRealtime } from '@/realtime/useRealtime'
import { useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { Bell, Bot, LogOut, MoreHorizontal, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import { roleLabel } from '@/auth/permissions'
import { useSession } from '@/auth/session'
import { feedback } from '@/lib/feedback'
import { OfflineBanner, UpdateBanner, Sheet, SyncChip, TopProgress, useBreakpoint } from '@/ui'

/** Unread notification count (30 s poll while visible, refetch on focus). Plays the alert tone when it goes up. */
function useUnread() {
  const bid = useSession((s) => s.business?.id ?? '')
  const q = useQuery({
    queryKey: ['notif-unread', bid],
    enabled: !!bid,
    refetchInterval: 30_000,
    queryFn: async ({ signal }) => Number((await api<{ unread?: number }>(bizPath(bid, '/notifications/unread-count'), { signal })).unread ?? 0),
  })
  const n = q.data ?? 0
  const prev = useRef<number | null>(null)
  useEffect(() => {
    if (q.data == null) return
    if (prev.current != null && n > prev.current) feedback('alert')
    prev.current = n
  }, [n, q.data])
  return n
}

function BellLink({ count }: { count: number }) {
  return (
    <NavLink to="/notifications" aria-label={count ? `Notifications, ${count} unread` : 'Notifications'} className="relative grid size-11 place-items-center rounded-full hover:bg-surface2">
      <Bell className="size-6 text-body" />
      {count > 0 && <span className="absolute top-1 right-1 grid min-w-5 place-items-center rounded-full bg-error px-1 text-xs font-extrabold text-white">{count > 99 ? '99+' : count}</span>}
    </NavLink>
  )
}
import { OWNER_MANAGE, OWNER_TABS, STAFF_TABS, type NavItem } from './nav'
import { QuickActions } from './QuickActions'

function isActive(loc: string, to: string) {
  return loc === to || loc.startsWith(`${to}/`)
}

function RailLink({ item, labels, badge = 0 }: { item: NavItem; labels: boolean; badge?: number }) {
  const loc = useLocation().pathname
  const Icon = item.icon
  return (
    <NavLink
      to={item.to}
      title={item.label}
      aria-label={labels ? undefined : item.label}
      className={clsx(
        'flex min-h-12 items-center gap-3 rounded-md px-3 text-base font-semibold',
        isActive(loc, item.to) ? 'bg-primary-soft text-primary' : 'text-body hover:bg-surface2',
        !labels && 'justify-center',
      )}
    >
      <Icon className="size-5 shrink-0" />
      {labels && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
      {badge > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-error px-1 text-xs font-extrabold text-white" aria-label={`${badge} unread`}>{badge > 99 ? '99+' : badge}</span>}
    </NavLink>
  )
}

export function AppShell({ variant }: { variant: 'owner' | 'staff' }) {
  useRealtime()
  useAlertWatcher()
  const unread = useUnread()
  const bp = useBreakpoint()
  const loc = useLocation().pathname
  const nav = useNavigate()
  const { business, profile, signOut } = useSession()
  const [more, setMore] = useState(false)
  const [quick, setQuick] = useState(false)
  const tabs = variant === 'owner' ? OWNER_TABS : STAFF_TABS
  const manage = variant === 'owner' ? OWNER_MANAGE : []
  const labels = typeof window !== 'undefined' && window.matchMedia('(min-width: 900px)').matches
  const title = business?.branding_title || business?.name || 'Harisree Warehouse'
  const role = business ? roleLabel(business.role, profile?.is_super_admin) : ''

  const logout = () => {
    signOut()
    nav('/login', { replace: true })
  }

  // Full-screen routes (Dart pushes the purchase wizard above the shell): no bottom nav or FAB.
  const fullScreen = /^\/purchase\/(new|edit\/)/.test(loc)
  const atHome = loc === '/home' || loc === '/staff/home'

  if (bp === 'phone') {
    // Phone: bottom nav. Owner shows 5 tabs + FAB; staff shows 4 tabs + More (staff_shell_screen.dart).
    const bottom = variant === 'owner' ? tabs : tabs.slice(0, 4)
    const overflow = variant === 'owner' ? manage : [...tabs.slice(4), ...manage]
    return (
      <div className="flex min-h-dvh flex-col">
        <TopProgress />
        <header className={clsx('sticky top-0 z-20 flex items-center gap-2 border-b border-white/60 bg-white/75 px-4 backdrop-blur-xl', atHome ? 'min-h-14' : 'min-h-12')}>
          <img src="/logo.webp" alt="" className={clsx('rounded-md', atHome ? 'size-8' : 'size-7')} />
          {atHome ? (
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{title}</p>
              <p className="text-xs text-muted">{role}</p>
            </div>
          ) : <div className="flex-1" />}
          <SyncChip />
          <BellLink count={unread} />
        </header>
        <OfflineBanner />
        <UpdateBanner />
        <main key={loc} className={clsx('page-in', fullScreen ? 'flex-1 px-4 pt-4 pb-4' : 'flex-1 px-4 pt-4 pb-24')}>
          <Outlet />
        </main>
        {/* The robot stays off dense lists (stock, purchases): it would cover the row actions. The Assistant is also in the More menu. */}
        {variant === 'owner' && !fullScreen && !/^\/(assistant|stock$|purchase$|reports\/ai|sales(\/|$)|purchase\/scan-draft|contacts$|settings(\/help)?$|notifications$|barcode\/|stock\/missing-barcodes|catalog(\/item\/|$)|purchase\/detail\/)/.test(loc) && (
          <button
            type="button"
            aria-label="Harisree Assistant"
            onClick={() => nav('/assistant')}
            className="fixed right-4 bottom-[9.25rem] z-20 grid size-14 place-items-center rounded-full border border-border bg-card text-primary shadow-lg"
          >
            <Bot className="size-6" />
          </button>
        )}
        {variant === 'owner' && !fullScreen && !/^\/(assistant|purchase$|reports\/ai|sales(\/|$)|purchase\/scan-draft|contacts$|settings(\/help)?$|notifications$|barcode\/|stock\/missing-barcodes|catalog(\/item\/|$)|purchase\/detail\/)/.test(loc) && (
          <button
            type="button"
            aria-label="New purchase"
            onClick={() => setQuick(true)}
            className="fixed right-4 bottom-20 z-20 grid size-14 place-items-center rounded-full bg-primary text-white shadow-lg"
          >
            <Plus className="size-6" />
          </button>
        )}
        {!fullScreen && <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t border-white/60 bg-white/80 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl">
          {bottom.map((t) => {
            const Icon = t.icon
            const active = isActive(loc, t.to)
            return (
              <NavLink key={t.to} to={t.to} className={clsx('flex min-h-16 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold', active ? 'text-primary' : 'text-muted')}>
                <Icon className="size-6" />
                {t.label}
              </NavLink>
            )
          })}
          <button type="button" onClick={() => setMore(true)} className="flex min-h-16 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold text-muted">
            <MoreHorizontal className="size-6" />
            More
          </button>
        </nav>}
        <Sheet open={more} onClose={() => setMore(false)} title="More">
          <div className="flex flex-col gap-1 pb-[max(1rem,env(safe-area-inset-bottom))]" onClick={() => setMore(false)}>
            {overflow.map((i) => (
              <RailLink key={i.to} item={i} labels badge={i.to === "/notifications" ? unread : 0} />
            ))}
            <button type="button" onClick={logout} className="mt-2 flex min-h-12 items-center gap-3 rounded-md border-t border-border px-3 pt-2 font-semibold text-error hover:bg-error/5">
              <LogOut className="size-5" /> Sign out
            </button>
          </div>
        </Sheet>
        <QuickActions open={quick} onClose={() => setQuick(false)} />
      </div>
    )
  }

  // Tablet/desktop: side rail, labels from 900px (DESIGN.md navigationRailLabels).
  return (
    <div className="flex min-h-dvh">
      <aside className={clsx('sticky top-0 flex h-dvh shrink-0 flex-col gap-1 border-r border-border bg-card p-3', labels ? 'w-60' : 'w-20')}>
        <div className={clsx('mb-3 flex items-center gap-2 px-1', !labels && 'justify-center')}>
          <img src="/logo.webp" alt="" className="size-9 rounded-sm" />
          {labels && (
            <div className="min-w-0">
              <p className="truncate font-bold">{title}</p>
              <p className="text-xs text-muted">{role}</p>
            </div>
          )}
        </div>
        {variant === 'owner' && (
          <button
            type="button"
            onClick={() => setQuick(true)}
            aria-label="New purchase"
            title="New purchase"
            className={clsx('mb-2 flex min-h-12 items-center gap-2 rounded-md bg-primary px-3 font-semibold text-white', !labels && 'justify-center')}
          >
            <Plus className="size-5" />
            {labels && 'New'}
          </button>
        )}
        {tabs.map((t) => (
          <RailLink key={t.to} item={t} labels={labels} badge={t.to === "/notifications" ? unread : 0} />
        ))}
        {manage.length > 0 && (
          <>
            {labels && <p className="mt-4 px-3 text-xs font-semibold tracking-wide text-muted uppercase">Manage</p>}
            {manage.map((t) => (
              <RailLink key={t.to} item={t} labels={labels} badge={t.to === "/notifications" ? unread : 0} />
            ))}
          </>
        )}
        <div className="flex-1" />
        <div className="mb-1 flex justify-center"><SyncChip /></div>
        <button type="button" onClick={logout} title="Sign out" className={clsx('flex min-h-12 items-center gap-3 rounded-md px-3 font-semibold text-error hover:bg-error/5', !labels && 'justify-center')}>
          <LogOut className="size-5" />
          {labels && 'Sign out'}
        </button>
      </aside>
      <main className="min-w-0 flex-1">
        <TopProgress />
        <OfflineBanner />
        <UpdateBanner />
        <div key={loc} className="page-in mx-auto max-w-[1440px] px-6 py-6">
          <Outlet />
        </div>
      </main>
      <QuickActions open={quick} onClose={() => setQuick(false)} />
    </div>
  )
}
