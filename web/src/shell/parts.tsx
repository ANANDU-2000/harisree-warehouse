import { useQuery } from '@tanstack/react-query'
import { GBell } from '@/ui/Glyph'
import { useEffect, useRef } from 'react'
import { NavLink } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useSession } from '@/auth/session'
import { feedback } from '@/lib/feedback'

export function isActive(loc: string, to: string) {
  if (to === '/settings' && loc.startsWith('/settings/help')) return false // Help has its own menu entry
  return loc === to || loc.startsWith(`${to}/`)
}

/** Unread notification count (30 s poll while visible, refetch on focus). Plays the alert tone when it goes up. */
export function useUnread() {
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

/** Shared icon button box: 40px on phone, 36px from 600px; icon 20px / 18px. */
export const ICON_BTN = 'relative grid size-10 shrink-0 place-items-center rounded-full text-body transition hover:bg-surface2 active:bg-surface2 tablet:size-9'

export function BellLink({ count }: { count: number }) {
  return (
    <NavLink to="/notifications" aria-label={count ? `Notifications, ${count} unread` : 'Notifications'} className={ICON_BTN}>
      <GBell className="size-5" />
      {count > 0 && <span className="absolute top-0.5 right-0.5 grid min-w-4 place-items-center rounded-full bg-error px-1 text-[10px] leading-4 font-bold text-white">{count > 99 ? '99+' : count}</span>}
    </NavLink>
  )
}
