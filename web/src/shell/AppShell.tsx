import { GuideHost } from '@/features/guide/GuideHost'
import { clsx } from 'clsx'
import { ChevronRight, LogOut, MoreHorizontal, Plus } from '@/ui/icons'
import { lazy, Suspense, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { useAlertWatcher } from '@/realtime/useAlertWatcher'
import { useRealtime } from '@/realtime/useRealtime'
import { roleLabel } from '@/auth/permissions'
import { useIsStaff, useSession } from '@/auth/session'
import { OfflineBanner, UpdateBanner, Sheet, TopProgress, useBreakpoint } from '@/ui'
import { OWNER_MAIN, OWNER_MANAGE, OWNER_TABS, STAFF_MORE, STAFF_TABS, type NavItem } from './nav'
import { isActive, useUnread } from './parts'
import { AdvisorHost } from '@/features/advisor/AdvisorHost'
import { useTalk } from '@/features/advisor/liveTalk'
import { QuickActions } from './QuickActions'
import { Sidebar, useSidebar } from './Sidebar'
import { TopBar } from './TopBar'
import { hasHistory, parentPath, usePageH1 } from './titleHooks'
import './shell.css'

const StockSheets = lazy(() => import('@/features/stock/ItemStockCard'))
const Sheets = () => <Suspense fallback={null}><StockSheets /></Suspense>

const TILE_TINT: Record<string, string> = {
  '/reports': 'bg-info-bg text-info', '/reports/ai': 'bg-info-bg text-info', '/sales': 'bg-success-bg text-success', '/contacts': 'bg-primary-soft text-primary',
  '/catalog': 'bg-warning-bg text-warning', '/barcode/scan': 'bg-warning-bg text-warning', '/assistant': 'bg-primary-soft text-primary', '/search': 'bg-surface2 text-text',
  '/staff/deliveries': 'bg-warning-bg text-warning', '/staff/tasks': 'bg-success-bg text-success',
}
const MORE_GROUPS: [string, string[]][] = [
  ['Business', ['/reports', '/reports/ai', '/sales', '/contacts']],
  ['Items and tools', ['/staff/deliveries', '/staff/tasks', '/catalog', '/barcode/scan', '/assistant', '/search']],
  ['Account', ['/settings', '/settings/help']],
]
/** Phone "More": groups of icon tiles; anything not in a group still shows, under "Other". */
function MoreTiles({ items }: { items: NavItem[] }) {
  const known = MORE_GROUPS.flatMap(([, r]) => r)
  const groups = MORE_GROUPS.map(([g, r]) => [g, r.map((to) => items.find((i) => i.to === to)).filter(Boolean) as NavItem[]] as const)
  const rest = items.filter((i) => !known.includes(i.to))
  const shown = [...groups, ['Work', rest] as const].filter(([, l]) => l.length > 0)
  return <>{shown.map(([g, list]) => (
    <section key={g} className="mt-4 first:mt-0">
      <h3 className="mb-2 text-[13px] font-semibold text-muted">{g}</h3>
      <div className="grid grid-cols-4 gap-x-2 gap-y-3">{list.map((i) => {
        const Icon = i.icon
        return (
          <NavLink key={i.to} to={i.to} end className="flex min-w-0 flex-col items-center gap-1.5 rounded-xl text-center text-[13px] leading-4 font-medium text-text active:opacity-70">
            <span className={clsx('grid size-14 place-items-center rounded-2xl', TILE_TINT[i.to] ?? 'bg-surface2 text-text')}><Icon className="size-6" /></span>
            {i.label}
          </NavLink>)
      })}</div>
    </section>))}</>
}

const FORMS = /^\/(catalog\/(item\/(create|[^/]+\/edit)|quick-add|new-category)|contacts\/supplier\/new|suppliers\/quick-create|brokers\/quick-create|barcode|operations\/|purchase\/scan-draft|staff\/(receive|deliveries\/)|settings)|\/(edit|receive|verify)$/

export function AppShell({ variant: page }: { variant: 'owner' | 'staff' }) {
  const variant = useIsStaff() ? 'staff' : page // staff keep their own tabs on the shared pages (Settings, guide, assistant)
  useRealtime()
  useAlertWatcher()
  const unread = useUnread()
  const bp = useBreakpoint()
  const { pathname: loc, search } = useLocation()
  const nav = useNavigate()
  const { business, profile, signOut } = useSession()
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
  // The assistant has the whole screen: no title bar, no tabs, only its own small header and message line.
  const chat = loc === '/assistant'
  // The circle stays away from forms and full screens, where it would cover a button; a talk that is on is always shown.
  const canHost = !fullScreen && !chat && !FORMS.test(loc) && !(loc === '/waiting' && search.includes('open='))
  const talkOpen = useTalk((s) => s.open)
  const atHome = loc === '/home' || loc === '/staff/home'
  // The quick-add button lives on Home and Purchases only, so it never sits over rows elsewhere.
  const narrowForm = /^\/(catalog\/(item\/(create|[^/]+\/edit)|quick-add|new-category)|contacts\/supplier\/new|suppliers\/quick-create|brokers\/quick-create|settings(\/(business|backup))?$)/.test(loc)

  if (bp === 'phone') {
    // Phone: bottom nav. Owner shows 5 tabs; staff shows 4 tabs + More (staff_shell_screen.dart).
    // Owner: Home, Stock, [+], Purchases, More. Reports/Contacts/Search live under More.
    const pickTab = (to: string) => tabs.find((t) => t.to === to)
    const bottom = variant === 'owner' ? ['/home', '/stock'].map(pickTab).filter(Boolean) as typeof tabs : tabs.slice(0, 4)
    const bottomRight = variant === 'owner' ? ['/purchase'].map(pickTab).filter(Boolean) as typeof tabs : []
    const overflow = variant === 'owner' ? [...['/reports', '/search'].map(pickTab).filter(Boolean) as typeof tabs, ...OWNER_MANAGE.filter((i) => i.to !== '/notifications')] : [...tabs.slice(4), ...OWNER_MANAGE.filter((i) => STAFF_MORE.includes(i.to))]
    // Reference pattern: top bar and tab bar only on root screens; pushed screens (details, forms) get the whole viewport and their own back header.
    const roots = new Set<string>([...tabs.map((t) => t.to), ...overflow.map((t) => t.to), '/home', '/staff/home'])
    const chrome = !fullScreen && !chat && roots.has(loc)
    const rootLabel = [...tabs, ...overflow].find((t) => isActive(loc, t.to))?.label
    const primaryRoots = new Set<string>([...bottom, ...bottomRight].map((t) => t.to).concat(['/home', '/staff/home']))
    const barTitle = atHome ? 'Home' : (h1 || rootLabel || title)
    return (
      <div className={clsx('flex flex-col', chat ? 'h-dvh overflow-hidden' : 'min-h-dvh')} style={{ ['--nav-h' as string]: chrome ? 'calc(3.5rem + env(safe-area-inset-bottom))' : 'env(safe-area-inset-bottom)' }}>
        <TopProgress />
        {chrome && <TopBar phone owner={variant === 'owner'} title={barTitle} unread={unread} hideSearch={/^\/(stock|purchase|search|contacts|staff\/(stock|search))/.test(loc)} onBack={primaryRoots.has(loc) ? undefined : goBack} />}
        <OfflineBanner />
        <UpdateBanner />
        <main key={loc} ref={contentRef} data-chrome={fullScreen || chat ? 'none' : chrome ? 'root' : 'push'} className={clsx('shell-main page-in flex-1', chat ? 'flex min-h-0' : 'px-4', chat ? '' : chrome ? 'pt-2 pb-[calc(8.5rem+env(safe-area-inset-bottom))]' : canHost ? 'pt-2 pb-[calc(5.5rem+env(safe-area-inset-bottom))]' : 'pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))]')}>
          <Outlet />
        </main>
        {chrome && (
          <nav className="fixed inset-x-0 bottom-0 z-20 flex h-[calc(3.5rem+env(safe-area-inset-bottom))] border-t border-border bg-card pb-[env(safe-area-inset-bottom)] backdrop-blur-xl">
            {bottom.map((t) => {
              const Icon = t.icon
              const active = isActive(loc, t.to)
              return (
                <NavLink key={t.to} to={t.to} className={clsx('flex flex-1 flex-col items-center justify-center text-[11px] font-medium', active ? 'text-text' : 'text-text')}>
                  <Icon className="size-[22px]" filled={active} />
                  <span className={clsx('text-[11px] leading-3', active ? 'font-semibold' : 'font-medium text-muted')}>{t.label}</span>
                </NavLink>
              )
            })}
            {variant === 'owner' && (
              <button type="button" aria-label="New purchase" onClick={() => setQuick(true)} className="flex flex-1 items-center justify-center">
                <span className="grid size-11 place-items-center rounded-xl bg-primary text-white active:scale-95"><Plus className="size-5" strokeWidth={2.4} /></span>
              </button>
            )}
            {bottomRight.map((t) => {
              const Icon = t.icon
              const active = isActive(loc, t.to)
              return (
                <NavLink key={t.to} to={t.to} className="flex flex-1 flex-col items-center justify-center text-[11px] font-medium text-text">
                  <Icon className="size-[22px]" filled={active} />
                  <span className={clsx('text-[11px] leading-3', active ? 'font-semibold' : 'font-medium text-muted')}>{t.label}</span>
                </NavLink>
              )
            })}
            <button type="button" onClick={() => setMore(true)} className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-text">
              <MoreHorizontal className="size-[22px]" strokeWidth={2} />
              <span className="text-[11px] leading-3 font-medium text-muted">More</span>
            </button>
          </nav>
        )}
        <Sheet open={more} onClose={() => setMore(false)} title="More">
          <div className="pb-[max(1rem,env(safe-area-inset-bottom))]" onClick={() => setMore(false)} data-testid="more-menu">
            <button type="button" onClick={() => void nav('/settings')} className="mb-4 flex w-full items-center gap-3 rounded-2xl border border-border bg-card p-3 text-left">
              <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-lg font-bold text-white">{(profile?.name || title).trim().charAt(0).toUpperCase()}</span>
              <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold">{profile?.name || title}</span><span className="block truncate text-sm text-muted">{business ? `${roleLabel(business.role, profile?.is_super_admin)} · ${title}` : title}</span></span>
              <ChevronRight className="size-4 shrink-0 text-muted" />
            </button>
            <MoreTiles items={overflow} />
            <button type="button" onClick={logout} className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-error-bg text-[15px] font-semibold text-error"><LogOut className="size-5" />Sign out</button>
          </div>
        </Sheet>
        <AdvisorHost hidden={!canHost} />
        <QuickActions open={quick} onClose={() => setQuick(false)} />
        <Sheets />
      <GuideHost />
      </div>
    )
  }

  // Tablet/desktop: collapsible sidebar + 56px top bar.
  const deskRoots = [...tabs, ...OWNER_MANAGE, ...OWNER_MAIN]
  const deskLabel = deskRoots.find((t) => isActive(loc, t.to))?.label
  const isRoot = atHome || deskRoots.some((t) => t.to === loc)
  return (
    <div className={clsx('flex min-h-dvh', talkOpen && bp === 'desktop' && !/^\/stock$/.test(loc) && 'pr-[400px]')}>
      <Sidebar variant={variant} expanded={side.expanded} onToggle={side.toggle} onSignOut={logout} />
      <main className={clsx('flex min-w-0 flex-1 flex-col', chat && 'h-dvh overflow-hidden')}>
        {!chat && <TopBar title={atHome ? 'Home' : (h1 || deskLabel || title)} unread={unread} onBack={isRoot || fullScreen ? undefined : goBack} onNew={variant === 'owner' && !fullScreen ? () => setQuick(true) : undefined} />}
        <TopProgress />
        <OfflineBanner />
        <UpdateBanner />
        <div key={loc} ref={contentRef as React.RefObject<HTMLDivElement>} data-chrome="desk" className={clsx('shell-main page-in mx-auto w-full flex-1', chat ? 'flex min-h-0 max-w-none' : narrowForm ? 'max-w-[880px] px-6 py-4' : 'max-w-[1400px] px-6 pt-4', !chat && !narrowForm && (canHost ? 'pb-24' : 'pb-4'))}>
          <Outlet />
        </div>
      </main>
      <AdvisorHost hidden={!canHost} />
      <QuickActions open={quick} onClose={() => setQuick(false)} />
      <Sheets />
      <GuideHost />
    </div>
  )
}
