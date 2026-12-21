/** /sales: bills to customers, newest first. */
import { useQuery } from '@tanstack/react-query'
import { Plus, Search } from '@/ui/icons'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, Chip, EmptyState, ErrorState, PageHeader, SkeletonList, StatusBadge, formatDate, formatMoney } from '@/ui'
import type { Sale } from './salesApi'

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const RANGES = [
  { id: 'today', label: 'Today', days: 0 }, { id: 'week', label: '7 days', days: 6 }, { id: 'month', label: '30 days', days: 29 }, { id: 'all', label: 'All', days: -1 },
] as const

export default function SalesListPage() {
  const bid = useBusinessId()
  const nav = useNavigate()
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('week')
  const [q, setQ] = useState('')
  const q1 = useQuery({
    queryKey: ['sales', bid, range, q],
    enabled: !!bid,
    queryFn: ({ signal }) => {
      const r = RANGES.find((x) => x.id === range)!
      const from = r.days < 0 ? undefined : iso(new Date(Date.now() - r.days * 86_400_000))
      return api<Sale[]>(bizPath(bid, '/sales'), { query: { date_from: from, q: q.trim() || undefined, limit: 100 }, signal })
    },
  })
  const rows = q1.data ?? []
  const active = rows.filter((s) => s.status === 'active')
  const total = active.reduce((a, s) => a + Number(s.total), 0)
  const due = active.reduce((a, s) => a + Number(s.balance), 0)

  return (
    <div data-testid="sales-page" className="mx-auto max-w-4xl space-y-3 pb-32">
      <PageHeader title="Sales" subtitle="Bills to customers" actions={<Button onClick={() => nav('/sales/new')} className="min-h-12 tablet:hidden"><Plus className="size-5" /> New bill</Button>} />
      <div className="flex items-center gap-2">
        <label className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-xl border-2 border-border bg-card px-3">
          <Search className="size-5 shrink-0 text-muted" />
          <input aria-label="Search bill or customer" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search bill or customer" className="min-w-0 flex-1 bg-transparent text-base text-text placeholder:text-muted outline-none" />
        </label>
        <Button onClick={() => nav('/sales/new')} className="min-h-12 shrink-0 max-tablet:hidden"><Plus className="size-5" /> New bill</Button>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Date range">
        {RANGES.map((r) => <Chip key={r.id} selected={range === r.id} onClick={() => setRange(r.id)}>{r.label}</Chip>)}
      </div>
      {!q1.isLoading && !q1.isError && rows.length > 0 && (
        <div className="grid grid-cols-3 gap-2 text-center" data-testid="sales-strip">
          <Card className="p-3"><p className="text-xs text-muted">Bills</p><p className="text-lg font-bold">{active.length}</p></Card>
          <Card className="p-3"><p className="text-xs text-muted">Sales</p><p className="text-lg font-bold">{formatMoney(total)}</p></Card>
          <Card className="p-3"><p className="text-xs text-muted">To collect</p><p className="text-lg font-bold">{formatMoney(due)}</p></Card>
        </div>
      )}
      {q1.isLoading ? <SkeletonList rows={5} /> : q1.isError ? <ErrorState message={friendlyApiError(q1.error)} onRetry={() => void q1.refetch()} /> : rows.length === 0 ? (
        <EmptyState title="No bills yet" message="Create a bill and the stock will go down automatically." action={<Button onClick={() => nav('/sales/new')} className="min-h-12">New bill</Button>} />
      ) : (
        <ul className="space-y-2">
          {rows.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => nav(`/sales/${s.id}`)} className="w-full min-h-16 rounded-xl border border-border bg-card p-3 text-left active:bg-surface2" data-testid="sale-row">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-base font-semibold text-text">{s.customer_name || 'Walk-in customer'}</p>
                    <p className="text-sm text-muted">{s.bill_number} · {formatDate(s.sale_date)} · {s.lines.length} item{s.lines.length === 1 ? '' : 's'}</p>
                  </div>
                  <p className={`shrink-0 text-base font-bold ${s.status === 'void' ? 'text-muted line-through' : 'text-text'}`}>{formatMoney(s.total)}</p>
                </div>
                <div className="flex gap-2 pt-1">
                  {s.status === 'void' ? <StatusBadge tone="error">Void</StatusBadge> : Number(s.balance) > 0 ? <StatusBadge tone="warning">Due {formatMoney(s.balance)}</StatusBadge> : <StatusBadge tone="success">Paid</StatusBadge>}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
