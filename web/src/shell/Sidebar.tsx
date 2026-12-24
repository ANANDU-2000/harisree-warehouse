import { clsx } from 'clsx'
import { LogOut, PanelLeftClose, PanelLeftOpen } from '@/ui/icons'
import { useCallback, useEffect, useState } from 'react'
import { NavLink, useLocation } from 'react-router'
import { OWNER_MAIN, OWNER_MANAGE, STAFF_MORE, STAFF_TABS, type NavItem } from './nav'
import { isActive } from './parts'

const KEY = 'hx.sidebar'
const read = (): 'collapsed' | 'expanded' | null => {
  try { const v = localStorage.getItem(KEY); return v === 'collapsed' || v === 'expanded' ? v : null } catch { return null }
}

/** Expanded/collapsed state: the user's saved choice wins; otherwise expanded from 1280px. */
export function useSidebar() {
  const [pref, setPref] = useState(read)
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1280px)').matches)
  useEffect(() => {
    const m = window.matchMedia('(min-width: 1280px)')
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  const expanded = pref ? pref === 'expanded' : wide
  const toggle = useCallback(() => {
    const next = expanded ? 'collapsed' : 'expanded'
    setPref(next)
    try { localStorage.setItem(KEY, next) } catch { /* private mode */ }
  }, [expanded])
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (e.key !== '[' || e.ctrlKey || e.metaKey || e.altKey || (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) || t?.isContentEditable) return
      toggle()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [toggle])
  return { expanded, toggle }
}

function Item({ item, expanded, badge = 0 }: { item: NavItem; expanded: boolean; badge?: number }) {
  const loc = useLocation().pathname
  const Icon = item.icon
  const active = isActive(loc, item.to)
  return (
    <NavLink
      to={item.to}
      aria-label={expanded ? undefined : item.label}
      className={clsx(
        'group relative flex h-10 shrink-0 [@media(max-height:720px)]:h-9 items-center gap-3 rounded-lg text-[14px] font-medium transition-colors',
        expanded ? 'px-2.5' : 'justify-center',
        active ? 'bg-primary-soft text-primary' : 'text-body hover:bg-surface2',
      )}
    >
      {active && <span className="absolute top-2 bottom-2 -left-2 w-[3px] rounded-full bg-primary" aria-hidden />}
      <span className="relative grid shrink-0 place-items-center">
        <Icon className="size-[19px]" strokeWidth={1.75} />
        {badge > 0 && !expanded && <span className="absolute -top-1 -right-1.5 size-2 rounded-full bg-error" aria-hidden />}
      </span>
      {expanded && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
      {expanded && badge > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-error px-1 text-[11px] font-bold text-white" aria-label={`${badge} unread`}>{badge > 99 ? '99+' : badge}</span>}
      {!expanded && (
        <span role="tooltip" className="pointer-events-none absolute top-1/2 left-full z-50 ml-2 -translate-y-1/2 rounded-md bg-text px-2 py-1 text-xs font-medium whitespace-nowrap text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-aria-[current=page]:hidden">
          {item.label}
        </span>
      )}
    </NavLink>
  )
}

export function Sidebar({ variant, expanded, onToggle, onSignOut }: {
  variant: 'owner' | 'staff'; expanded: boolean; onToggle: () => void; onSignOut: () => void
}) {
  const main = variant === 'owner' ? OWNER_MAIN : STAFF_TABS
  const manage = variant === 'owner' ? OWNER_MANAGE.filter((i) => i.to !== '/contacts' && i.to !== '/notifications') : OWNER_MANAGE.filter((i) => STAFF_MORE.includes(i.to))
  const head = 'px-2.5 pt-3 pb-1 text-[11px] font-semibold tracking-wide text-muted uppercase'
  return (
    <aside className={clsx('sticky top-0 z-30 flex h-dvh shrink-0 flex-col border-r border-white/60 bg-white/80 py-3 backdrop-blur-xl transition-[width] duration-200 motion-reduce:transition-none', expanded ? 'w-52 px-2' : 'w-[60px] px-2')}
      data-testid="sidebar" data-expanded={expanded}>
      <div className={clsx('mb-2 [@media(max-height:720px)]:mb-0 flex h-10 shrink-0 items-center gap-2', !expanded && 'justify-center')}>
        <img src="/logo.webp" alt="" className="size-[30px] rounded-lg" />
        {expanded && <p className="min-w-0 flex-1 truncate text-[14px] font-semibold text-primary">Harisree</p>}
      </div>
      {/* Short windows: rows get closer, then the menu scrolls inside itself so Sign out stays on screen. Collapsed scrolls only when it must: scrolling cuts off the hover labels. */}
      <nav aria-label="Main" className={clsx('-mx-2 flex min-h-0 flex-1 flex-col gap-0.5 px-2 [scrollbar-width:thin] [@media(max-height:720px)]:gap-0', expanded ? 'overflow-y-auto' : '[@media(max-height:610px)]:overflow-y-auto')}>
        {expanded && variant === 'owner' && <p className={head}>Main</p>}
        {main.map((t) => <Item key={t.to} item={t} expanded={expanded} />)}
        {manage.length > 0 && (
          <>
            {expanded ? <p className={head}>Manage</p> : <div className="mx-2 my-2 h-px bg-border" />}
            {manage.map((t) => <Item key={t.to} item={t} expanded={expanded} />)}
          </>
        )}
      </nav>
      <div className="flex shrink-0 flex-col">
        <button type="button" onClick={onToggle} aria-label={expanded ? 'Collapse sidebar' : 'Expand sidebar'} aria-expanded={expanded} title={expanded ? 'Collapse ([)' : 'Expand ([)'}
          className={clsx('flex h-10 [@media(max-height:720px)]:h-9 items-center gap-3 rounded-lg text-[14px] font-medium text-body hover:bg-surface2', expanded ? 'px-2.5' : 'justify-center')}>
          {expanded ? <PanelLeftClose className="size-[19px]" strokeWidth={1.75} /> : <PanelLeftOpen className="size-[19px]" strokeWidth={1.75} />}
          {expanded && 'Collapse'}
        </button>
        <button type="button" onClick={onSignOut} aria-label="Sign out" title="Sign out"
          className={clsx('flex h-10 [@media(max-height:720px)]:h-9 items-center gap-3 rounded-lg text-[14px] font-medium text-error hover:bg-error/5', expanded ? 'px-2.5' : 'justify-center')}>
          <LogOut className="size-[19px]" strokeWidth={1.75} />
          {expanded && 'Sign out'}
        </button>
      </div>
    </aside>
  )
}
