/** Port of staff_activity_page.dart (/staff/activity). */
import { useQuery } from '@tanstack/react-query'
import { History, ShoppingCart } from '@/ui/icons'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { Button, EmptyState, ErrorState, ListCard, PageHeader, RowText, Segmented, SkeletonList } from '@/ui'
import { staffActivityLabel } from './StaffHomePage'

type Row = Record<string, unknown>
const PERIODS = [['today', 'Today'], ['week', 'Week'], ['month', 'Month']] as const
const hm = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
function ago(at: Date) {
  const s = (Date.now() - at.getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`
  return at.toLocaleDateString('en-GB', { month: 'short', day: 'numeric' })
}

export default function StaffActivityPage() {
  const bid = useBusinessId()
  const nav = useNavigate()
  const [period, setPeriod] = useState<string>('today')
  const q = useQuery({
    queryKey: ['staff', bid, 'activity-log', period],
    enabled: !!bid,
    queryFn: ({ signal }) => api<Row[]>(bizPath(bid, '/activity-log'), { signal, query: { period, page: 1, per_page: 50 } }),
  })
  const rows = q.data ?? []
  return (
    <div data-testid="staff-activity-page" className="mx-auto max-w-3xl">
      <PageHeader title="My activity" back={<BackBtn to="/staff/home" />} />
      <Segmented className="mb-3" label="Period" value={period} options={PERIODS} onChange={setPeriod} />
      {q.isLoading ? <SkeletonList rows={10} />
        : q.isError ? <ErrorState message="Could not load activity" onRetry={() => void q.refetch()} />
        : rows.length === 0 ? <EmptyState title="No activity in this period" message="Scans, stock updates, and purchases appear here." action={<Button onClick={() => nav('/staff/scan')}>Scan barcode</Button>} />
        : (
          <ListCard data-testid="staff-activity-list">
            {rows.map((r, i) => {
              const raw = String(r.action_type ?? '')
              const d = new Date(String(r.created_at ?? ''))
              const when = Number.isNaN(d.getTime()) ? new Date() : d
              const Icon = raw.toUpperCase().includes('PURCHASE') ? ShoppingCart : History
              return (
                <li key={i} className="flex min-h-16 items-center gap-3 px-4 py-2.5" data-testid="staff-activity-row">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-primary"><Icon className="size-[18px]" /></span>
                  <RowText wrap title={staffActivityLabel(raw)} sub={r.item_name ? String(r.item_name) : ''} />
                  <span className="shrink-0 text-right text-sm"><span className="block font-semibold text-text">{ago(when)}</span><span className="block text-muted">{hm.format(when)}</span></span>
                </li>
              )
            })}
          </ListCard>
        )}
    </div>
  )
}
