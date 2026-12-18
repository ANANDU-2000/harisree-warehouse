import { useRealtime } from '@/realtime/useRealtime'
import { clsx } from 'clsx'
import { LogOut, MoreHorizontal, Plus } from 'lucide-react'
import { useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { roleLabel } from '@/auth/permissions'
import { useSession } from '@/auth/session'
import { Sheet, useBreakpoint } from '@/ui'
import { OWNER_MANAGE, OWNER_TABS, STAFF_TABS, type NavItem } from './nav'
import { QuickActions } from './QuickActions'

function isActive(loc: string, to: string) {
  return loc === to || loc.startsWith(`${to}/`)
}

function RailLink({ item, labels }: { item: NavItem; labels: boolean }) {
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
      {labels && <span className="truncate">{item.label}</span>}
    </NavLink>
  )
}

export function AppShell({ variant }: { variant: 'owner' | 'staff' }) {
  useRealtime()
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

  if (bp === 'phone') {
    // Phone: bottom nav. Owner shows 5 tabs + FAB; staff shows 4 tabs + More (staff_shell_screen.dart).
    const bottom = variant === 'owner' ? tabs : tabs.slice(0, 4)
    const overflow = variant === 'owner' ? manage : [...tabs.slice(4), ...manage]
    return (
      <div className="flex min-h-dvh flex-col">
        <header className="sticky top-0 z-20 flex min-h-14 items-center gap-2 border-b border-border bg-card px-4">
          <img src="/logo.webp" alt="" className="size-8 rounded-sm" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold">{title}</p>
            <p className="text-xs text-muted">{role}</p>
          </div>
        </header>
        <main className={fullScreen ? "flex-1 px-4 pt-4 pb-4" : "flex-1 px-4 pt-4 pb-24"}>
          <Outlet />
        </main>
        {variant === 'owner' && !fullScreen && (
          <button
            type="button"
            aria-label="New purchase"
            onClick={() => setQuick(true)}
            className="fixed right-4 bottom-20 z-20 grid size-14 place-items-center rounded-full bg-primary text-white shadow-lg"
          >
            <Plus className="size-6" />
          </button>
        )}
        {!fullScreen && <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t border-border bg-card pb-[env(safe-area-inset-bottom)]">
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
          <div className="flex flex-col gap-1" onClick={() => setMore(false)}>
            {overflow.map((i) => (
              <RailLink key={i.to} item={i} labels />
            ))}
            <button type="button" onClick={logout} className="flex min-h-12 items-center gap-3 rounded-md px-3 font-semibold text-error hover:bg-error/5">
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
          <RailLink key={t.to} item={t} labels={labels} />
        ))}
        {manage.length > 0 && (
          <>
            {labels && <p className="mt-4 px-3 text-xs font-semibold tracking-wide text-muted uppercase">Manage</p>}
            {manage.map((t) => (
              <RailLink key={t.to} item={t} labels={labels} />
            ))}
          </>
        )}
        <div className="flex-1" />
        <button type="button" onClick={logout} title="Sign out" className={clsx('flex min-h-12 items-center gap-3 rounded-md px-3 font-semibold text-error hover:bg-error/5', !labels && 'justify-center')}>
          <LogOut className="size-5" />
          {labels && 'Sign out'}
        </button>
      </aside>
      <main className="min-w-0 flex-1 px-6 py-6">
        <div className="mx-auto max-w-[1440px]">
          <Outlet />
        </div>
      </main>
      <QuickActions open={quick} onClose={() => setQuick(false)} />
    </div>
  )
}
