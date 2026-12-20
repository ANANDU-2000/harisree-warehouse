/** Port of staff_activity_page.dart (/staff/activity). */
import { useQuery } from '@tanstack/react-query'
import { History, ShoppingCart } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { Button, Card, Chip, EmptyState, ErrorState, PageHeader, SkeletonList } from '@/ui'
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
    <div data-testid="staff-activity-page">
      <PageHeader title="My activity" back={<BackBtn to="/staff/home" />} />
      <div className="mb-3 flex gap-1.5">{PERIODS.map(([k, l]) => <Chip key={k} selected={period === k} onClick={() => setPeriod(k)}>{l}</Chip>)}</div>
      {q.isLoading ? <SkeletonList rows={10} />
        : q.isError ? <ErrorState message="Could not load activity" onRetry={() => void q.refetch()} />
        : rows.length === 0 ? <EmptyState title="No activity in this period" message="Scans, stock updates, and purchases appear here." action={<Button onClick={() => nav('/staff/scan')}>Scan barcode</Button>} />
        : (
          <Card className="divide-y divide-border p-0" data-testid="staff-activity-list">
            {rows.map((r, i) => {
              const raw = String(r.action_type ?? '')
              const d = new Date(String(r.created_at ?? ''))
              const when = Number.isNaN(d.getTime()) ? new Date() : d
              const Icon = raw.toUpperCase().includes('PURCHASE') ? ShoppingCart : History
              return (
                <div key={i} className="flex items-center gap-3 p-3" data-testid="staff-activity-row">
                  <span className="grid size-9 place-items-center rounded-full bg-primary-soft text-primary"><Icon className="size-[18px]" /></span>
                  <span className="min-w-0 flex-1"><span className="block font-extrabold">{staffActivityLabel(raw)}</span><span className="block text-body">{r.item_name ? String(r.item_name) : ''}</span></span>
                  <span className="text-right"><span className="block font-extrabold">{ago(when)}</span><span className="block text-muted">{hm.format(when)}</span></span>
                </div>
              )
            })}
          </Card>
        )}
    </div>
  )
}
