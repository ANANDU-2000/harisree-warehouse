import { clsx } from 'clsx'
import { LogOut, MoreHorizontal, Plus } from '@/ui/icons'
import { useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { useAlertWatcher } from '@/realtime/useAlertWatcher'
import { useRealtime } from '@/realtime/useRealtime'
import { useSession } from '@/auth/session'
import { OfflineBanner, UpdateBanner, Sheet, TopProgress, useBreakpoint } from '@/ui'
import { OWNER_MAIN, OWNER_MANAGE, OWNER_TABS, STAFF_TABS, type NavItem } from './nav'
import { isActive, useUnread } from './parts'
import { QuickActions } from './QuickActions'
import { Sidebar, useSidebar } from './Sidebar'
import { TopBar } from './TopBar'
import { hasHistory, parentPath, usePageH1 } from './titleHooks'
import './shell.css'

function MoreLink({ item }: { item: NavItem }) {
  const loc = useLocation().pathname
  const Icon = item.icon
  return (
    <NavLink to={item.to} className={clsx('flex min-h-12 items-center gap-3 rounded-lg px-3 text-base font-medium', isActive(loc, item.to) ? 'bg-primary-soft text-primary' : 'text-body hover:bg-surface2')}>
      <Icon className="size-5 shrink-0" strokeWidth={1.75} />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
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
  const { business, signOut } = useSession()
  const [more, setMore] = useState(false)
  const [quick, setQuick] = useState(false)
  const side = useSidebar()
  const contentRef = useRef<HTMLElement | null>(null)
  const h1 = usePageH1(contentRef, loc)
  const tabs = variant === 'owner' ? OWNER_TABS : STAFF_TABS
  const title = business?.branding_title || business?.name || 'Harisree Warehouse'
  const homePath = variant === 'owner' ? '/home' : '/staff/home'
  const goBack = () => (hasHistory() ? nav(-1) : nav(parentPath(loc, homePath), { replace: true }))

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
    const overflow = variant === 'owner' ? [...['/reports', '/search'].map(pickTab).filter(Boolean) as typeof tabs, ...OWNER_MANAGE.filter((i) => i.to !== '/notifications')] : tabs.slice(4)
    // Reference pattern: top bar and tab bar only on root screens; pushed screens (details, forms) get the whole viewport and their own back header.
    const roots = new Set<string>([...tabs.map((t) => t.to), ...overflow.map((t) => t.to), '/home', '/staff/home'])
    const chrome = !fullScreen && roots.has(loc)
    const rootLabel = [...tabs, ...overflow].find((t) => isActive(loc, t.to))?.label
    const barTitle = atHome ? title : (h1 || rootLabel || title)
    return (
      <div className="flex min-h-dvh flex-col" style={{ ['--nav-h' as string]: chrome ? 'calc(3.5rem + env(safe-area-inset-bottom))' : 'env(safe-area-inset-bottom)' }}>
        <TopProgress />
        {chrome && <TopBar phone owner={variant === 'owner'} title={barTitle} unread={unread} />}
        <OfflineBanner />
        <UpdateBanner />
        <main key={loc} ref={contentRef} data-chrome={fullScreen ? 'none' : chrome ? 'root' : 'push'} className={clsx('shell-main page-in flex-1 px-4', chrome ? 'pt-2 pb-[calc(4.5rem+env(safe-area-inset-bottom))]' : 'pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))]')}>
          <Outlet />
        </main>
        {chrome && (
          <nav className="fixed inset-x-0 bottom-0 z-20 flex h-[calc(3.5rem+env(safe-area-inset-bottom))] border-t border-border bg-card pb-[env(safe-area-inset-bottom)] backdrop-blur-xl">
            {bottom.map((t) => {
              const Icon = t.icon
              const active = isActive(loc, t.to)
              return (
                <NavLink key={t.to} to={t.to} className={clsx('flex flex-1 flex-col items-center justify-center text-[11px] font-medium', active ? 'text-text' : 'text-text')}>
                  <Icon className="size-6" filled={active} />
                  <span className="sr-only">{t.label}</span>
                </NavLink>
              )
            })}
            {variant === 'owner' && (
              <button type="button" aria-label="New purchase" onClick={() => setQuick(true)} className="flex flex-1 items-center justify-center">
                <span className="grid size-10 place-items-center rounded-xl bg-primary text-white active:scale-95"><Plus className="size-5" strokeWidth={2.4} /></span>
              </button>
            )}
            {bottomRight.map((t) => {
              const Icon = t.icon
              const active = isActive(loc, t.to)
              return (
                <NavLink key={t.to} to={t.to} className="flex flex-1 flex-col items-center justify-center text-[11px] font-medium text-text">
                  <Icon className="size-6" filled={active} />
                  <span className="sr-only">{t.label}</span>
                </NavLink>
              )
            })}
            <button type="button" onClick={() => setMore(true)} className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-text">
              <MoreHorizontal className="size-6" strokeWidth={2} />
              <span className="sr-only">More</span>
            </button>
          </nav>
        )}
        <Sheet open={more} onClose={() => setMore(false)} title="More">
          <div className="flex flex-col gap-1 pb-[max(1rem,env(safe-area-inset-bottom))]" onClick={() => setMore(false)}>
            {overflow.map((i) => (
              <MoreLink key={i.to} item={i} />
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
  const deskRoots = [...tabs, ...OWNER_MANAGE, ...OWNER_MAIN]
  const deskLabel = deskRoots.find((t) => isActive(loc, t.to))?.label
  const isRoot = atHome || deskRoots.some((t) => t.to === loc)
  return (
    <div className="flex min-h-dvh">
      <Sidebar variant={variant} expanded={side.expanded} onToggle={side.toggle} onSignOut={logout} />
      <main className="flex min-w-0 flex-1 flex-col">
        <TopBar title={atHome ? title : (h1 || deskLabel || title)} unread={unread} onBack={isRoot || /^\/purchase\/(new|[^/]+\/edit)/.test(loc) ? undefined : goBack} onNew={variant === 'owner' ? () => setQuick(true) : undefined} />
        <TopProgress />
        <OfflineBanner />
        <UpdateBanner />
        <div key={loc} ref={contentRef as React.RefObject<HTMLDivElement>} data-chrome="desk" className={clsx('shell-main page-in w-full flex-1 px-6 py-4', narrowForm ? 'max-w-[880px]' : 'max-w-[1400px]')}>
          <Outlet />
        </div>
      </main>
      <QuickActions open={quick} onClose={() => setQuick(false)} />
    </div>
  )
}
