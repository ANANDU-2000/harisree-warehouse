import { clsx } from 'clsx'
import { Bot, LogOut, MoreHorizontal, Plus } from '@/ui/icons'
import { useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { useAlertWatcher } from '@/realtime/useAlertWatcher'
import { useRealtime } from '@/realtime/useRealtime'
import { roleLabel } from '@/auth/permissions'
import { useSession } from '@/auth/session'
import { OfflineBanner, UpdateBanner, Sheet, SyncChip, TopProgress, useBreakpoint } from '@/ui'
import { OWNER_MANAGE, OWNER_TABS, STAFF_TABS, type NavItem } from './nav'
import { BellLink, isActive, useUnread } from './parts'
import { QuickActions } from './QuickActions'
import { Sidebar, useSidebar } from './Sidebar'
import { TopBar } from './TopBar'

function MoreLink({ item, badge = 0 }: { item: NavItem; badge?: number }) {
  const loc = useLocation().pathname
  const Icon = item.icon
  return (
    <NavLink to={item.to} className={clsx('flex min-h-12 items-center gap-3 rounded-lg px-3 text-base font-medium', isActive(loc, item.to) ? 'bg-primary-soft text-primary' : 'text-body hover:bg-surface2')}>
      <Icon className="size-5 shrink-0" strokeWidth={1.75} />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {badge > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-error px-1 text-xs font-bold text-white" aria-label={`${badge} unread`}>{badge > 99 ? '99+' : badge}</span>}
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
  const side = useSidebar()
  const tabs = variant === 'owner' ? OWNER_TABS : STAFF_TABS
  const title = business?.branding_title || business?.name || 'Harisree Warehouse'
  const role = business ? roleLabel(business.role, profile?.is_super_admin) : ''

  const logout = () => {
    signOut()
    nav('/login', { replace: true })
  }

  // Full-screen routes (Dart pushes the purchase wizard above the shell): no bottom nav or FAB.
  const fullScreen = /^\/purchase\/(new|edit\/)/.test(loc)
  const atHome = loc === '/home' || loc === '/staff/home'
  // The quick-add button lives on Home and Purchases only, so it never sits over rows elsewhere.
  const narrowForm = /^\/(catalog\/(item\/create|quick-add|new-category)|contacts\/supplier\/new|suppliers\/quick-create|brokers\/quick-create|settings(\/(business|backup))?$)/.test(loc)

  if (bp === 'phone') {
    // Phone: bottom nav. Owner shows 5 tabs; staff shows 4 tabs + More (staff_shell_screen.dart).
    // Owner: Home, Stock, [+], Purchases, More. Reports/Contacts/Search live under More.
    const pickTab = (to: string) => tabs.find((t) => t.to === to)
    const bottom = variant === 'owner' ? ['/home', '/stock'].map(pickTab).filter(Boolean) as typeof tabs : tabs.slice(0, 4)
    const bottomRight = variant === 'owner' ? ['/purchase'].map(pickTab).filter(Boolean) as typeof tabs : []
    const overflow = variant === 'owner' ? [...['/reports', '/search'].map(pickTab).filter(Boolean) as typeof tabs, ...OWNER_MANAGE] : tabs.slice(4)
    // Reference pattern: top bar and tab bar only on root screens; pushed screens (details, forms) get the whole viewport and their own back header.
    const roots = new Set<string>([...tabs.map((t) => t.to), ...overflow.map((t) => t.to), '/home', '/staff/home'])
    const chrome = !fullScreen && roots.has(loc)
    return (
      <div className="flex min-h-dvh flex-col" style={{ ['--nav-h' as string]: chrome ? 'calc(4rem + env(safe-area-inset-bottom))' : 'env(safe-area-inset-bottom)' }}>
        <TopProgress />
        {chrome && <header className="sticky top-0 z-20 flex h-[52px] items-center gap-2 border-b border-border bg-card px-4">
          <img src="/logo.webp" alt="" className="size-[30px] rounded-lg" />
          {atHome ? (
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-[14px] font-semibold">{title}</p>
              <p className="text-[11px] text-muted">{role}</p>
            </div>
          ) : <div className="flex-1" />}
          <SyncChip />
          {variant === 'owner' && (
            <button type="button" aria-label="Harisree Assistant" onClick={() => nav('/assistant')} className="grid size-10 place-items-center rounded-full text-primary hover:bg-surface2">
              <Bot className="size-5" strokeWidth={1.75} />
            </button>
          )}
          <BellLink count={unread} />
        </header>}
        <OfflineBanner />
        <UpdateBanner />
        <main key={loc} className={clsx('page-in flex-1 px-4', chrome ? 'pt-3 pb-[calc(5rem+env(safe-area-inset-bottom))]' : 'pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))]')}>
          <Outlet />
        </main>
        {chrome && (
          <nav className="fixed inset-x-0 bottom-0 z-20 flex h-[calc(4rem+env(safe-area-inset-bottom))] border-t border-border bg-card pb-[env(safe-area-inset-bottom)] backdrop-blur-xl">
            {bottom.map((t) => {
              const Icon = t.icon
              const active = isActive(loc, t.to)
              return (
                <NavLink key={t.to} to={t.to} className={clsx('flex flex-1 flex-col items-center justify-center text-[11px] font-medium', active ? 'text-text' : 'text-text')}>
                  <Icon className="size-[26px]" filled={active} />
                  <span className="sr-only">{t.label}</span>
                </NavLink>
              )
            })}
            {variant === 'owner' && (
              <button type="button" aria-label="New purchase" onClick={() => setQuick(true)} className="flex flex-1 items-center justify-center">
                <span className="grid size-11 place-items-center rounded-xl bg-primary text-white shadow-sm active:scale-95"><Plus className="size-6" strokeWidth={2.4} /></span>
              </button>
            )}
            {bottomRight.map((t) => {
              const Icon = t.icon
              const active = isActive(loc, t.to)
              return (
                <NavLink key={t.to} to={t.to} className="flex flex-1 flex-col items-center justify-center text-[11px] font-medium text-text">
                  <Icon className="size-[26px]" filled={active} />
                  <span className="sr-only">{t.label}</span>
                </NavLink>
              )
            })}
            <button type="button" onClick={() => setMore(true)} className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-text">
              <MoreHorizontal className="size-[26px]" strokeWidth={2} />
              <span className="sr-only">More</span>
            </button>
          </nav>
        )}
        <Sheet open={more} onClose={() => setMore(false)} title="More">
          <div className="flex flex-col gap-1 pb-[max(1rem,env(safe-area-inset-bottom))]" onClick={() => setMore(false)}>
            {overflow.map((i) => (
              <MoreLink key={i.to} item={i} badge={i.to === '/notifications' ? unread : 0} />
            ))}
            <button type="button" onClick={logout} className="flex min-h-12 items-center gap-3 rounded-lg px-3 font-medium text-error hover:bg-error/5">
              <LogOut className="size-5" strokeWidth={1.75} /> Sign out
            </button>
          </div>
        </Sheet>
        <QuickActions open={quick} onClose={() => setQuick(false)} />
      </div>
    )
  }

  // Tablet/desktop: collapsible sidebar + 56px top bar.
  return (
    <div className="flex min-h-dvh">
      <Sidebar variant={variant} expanded={side.expanded} onToggle={side.toggle} unread={unread} onSignOut={logout} />
      <main className="flex min-w-0 flex-1 flex-col">
        <TopBar title={title} role={role} unread={unread} onNew={variant === 'owner' ? () => setQuick(true) : undefined} />
        <TopProgress />
        <OfflineBanner />
        <UpdateBanner />
        <div key={loc} className={clsx('page-in w-full flex-1 px-6 py-5', narrowForm ? 'max-w-[760px]' : 'mx-auto max-w-[1440px]')}>
          <Outlet />
        </div>
      </main>
      <QuickActions open={quick} onClose={() => setQuick(false)} />
    </div>
  )
}
