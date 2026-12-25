/** Changes Claude or ChatGPT prepared, waiting for the owner's Save. The list, the number badge and the line on Home and Alerts. */
import { useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { Link } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId, useSession } from '@/auth/session'
import { ChevronRight, Sparkles } from '@/ui/icons'

export interface Waiting {
  id: string
  tool: string
  kind: 'purchase' | 'bill' | 'item' | 'change' | 'plain'
  title: string
  about: string
  /** which AI tool asked */
  source: string
  created_at: string
  expires_at: string
}

/** Only the owner connects AI tools, so nobody else asks the server. */
export function useWaiting() {
  const bid = useBusinessId()
  const owner = useSession((s) => (s.business?.role ?? '').toLowerCase() === 'owner' || !!s.profile?.is_super_admin)
  return useQuery({ queryKey: ['waiting', bid], enabled: !!bid && owner, staleTime: 20_000, refetchInterval: 60_000, queryFn: ({ signal }) => api<Waiting[]>(bizPath(bid, '/agent/pending'), { signal }) })
}

export const CountBadge = ({ n }: { n: number }) => <span className="grid h-6 min-w-6 shrink-0 place-items-center rounded-full bg-error px-1.5 text-[13px] font-bold text-white" data-testid="waiting-badge" aria-label={`${n} waiting`}>{n}</span>

export function WaitingBanner({ className }: { className?: string }) {
  const rows = useWaiting().data ?? []
  if (!rows.length) return null
  const one = rows[0]!
  return (
    <Link to={rows.length === 1 ? `/waiting?open=${one.id}` : '/waiting'} data-testid="waiting-banner" className={clsx('flex items-center gap-3 rounded-xl border-2 border-primary-soft2 bg-primary-soft px-4 py-3 text-left', className)}>
      <Sparkles className="size-6 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">
        <span className="block font-extrabold text-text">Waiting for you</span>
        <span className="block text-sm break-words text-body">{rows.length === 1 ? `${one.source}: ${one.title.toLowerCase()}, ${one.about}` : 'Check each one, then Save or Reject'}</span>
      </span>
      <CountBadge n={rows.length} />
      <ChevronRight className="size-5 shrink-0 text-muted" />
    </Link>
  )
}
