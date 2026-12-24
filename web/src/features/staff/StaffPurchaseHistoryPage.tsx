/** Port of staff_purchase_history_page.dart (/staff/purchase-history): Today / Week / All time / Low stock tabs. */
import { useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { AlertTriangle, CircleAlert } from '@/ui/icons'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { DeliveryBadge } from '@/features/purchase/components/DeliveryBadge'
import { listTradePurchases } from '@/features/purchase/api'
import { buildGroupedHistory } from '@/features/purchase/domain/historyPipeline'
import { purchaseItemHeadline, purchasePackSummary } from '@/features/purchase/domain/packDisplay'
import { deliveryOf, parseTradePurchase, PURCHASE_STATUS_COLOR, PURCHASE_STATUS_LABEL, statusOf, type TradePurchase } from '@/features/purchase/domain/tradePurchase'
import { formatStockQtyNumber } from '@/features/stock/stockList'
import { Button, Chip, EmptyState, ErrorState, ListCard, PageHeader, RowText, SearchField, SkeletonList } from '@/ui'

type Period = 'today' | 'week' | 'all'
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export function staffHistoryRange(period: Period, now = new Date()): { from?: string; to?: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (period === 'today') return { from: ymd(today), to: ymd(today) }
  if (period === 'week') {
    const start = new Date(today); start.setDate(today.getDate() - ((today.getDay() + 6) % 7))
    return { from: ymd(start), to: ymd(today) }
  }
  return {}
}

export function filterStaffPurchases(all: TradePurchase[], status: 'all' | 'pending' | 'delivered', query: string): TradePurchase[] {
  const q = query.trim().toLowerCase()
  return all.filter((p) => {
    if (status === 'pending' && p.isDelivered) return false
    if (status === 'delivered' && !p.isDelivered) return false
    if (!q) return true
    return [p.humanId, p.supplierName ?? '', ...p.lines.map((l) => l.itemName)].join(' ').toLowerCase().includes(q)
  })
}

type Low = { name?: string; current_stock?: unknown; in_hand?: unknown; reorder_level?: unknown; unit?: string }
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

const PERIODS: [Period, string][] = [['today', 'Today'], ['week', 'Week'], ['all', 'All time']]

export default function StaffPurchaseHistoryPage() {
  const bid = useBusinessId()
  const nav = useNavigate()
  const [tab, setTab] = useState<Period | 'low'>('today')
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<'all' | 'pending' | 'delivered'>('all')
  const [critical, setCritical] = useState(false)
  useEffect(() => { const t = setTimeout(() => setQuery(text.trim().toLowerCase()), 250); return () => clearTimeout(t) }, [text])

  const lowQ = useQuery({
    queryKey: ['staff', bid, 'low-stock-alerts'],
    enabled: !!bid,
    queryFn: async ({ signal }) => {
      const m = await api<{ items?: Low[] }>(bizPath(bid, '/stock/list'), { signal, query: { page: 1, per_page: 8, status: 'low', sort: 'stock_asc' } })
      return Array.isArray(m.items) ? m.items : []
    },
  })
  const period: Period = tab === 'low' ? 'today' : tab
  const pq = useQuery({
    queryKey: ['trade-purchases', bid, 'staff-history', period],
    enabled: !!bid && tab !== 'low',
    queryFn: async ({ signal }) => {
      const r = staffHistoryRange(period)
      return (await listTradePurchases(bid, { limit: 100, includeLines: true, purchaseFrom: r.from, purchaseTo: r.to, signal })).map(parseTradePurchase)
    },
  })
  const rows = useMemo(() => filterStaffPurchases(pq.data ?? [], status, query), [pq.data, status, query])
  const grouped = useMemo(() => buildGroupedHistory(rows), [rows])
  const lows = useMemo(() => (lowQ.data ?? []).filter((it) => {
    const cur = num(it.in_hand ?? it.current_stock), re = num(it.reorder_level)
    if (critical && (re <= 0 || cur > re * 0.5)) return false
    return !query || (it.name ?? '').toLowerCase().includes(query)
  }), [lowQ.data, critical, query])
  const clearSearch = () => { setText(''); setQuery('') }
  const searching = query.length > 0

  const noMatch = <EmptyState title="No matches" message="Try another spelling, or clear search." action={<Button onClick={clearSearch}>Clear search</Button>} />
  let body
  if (tab === 'low') {
    body = lowQ.isLoading ? <SkeletonList rows={8} />
      : lowQ.isError ? <ErrorState message="Could not load low stock. Check your connection, then retry." onRetry={() => void lowQ.refetch()} />
      : lows.length === 0 ? (searching ? noMatch : <EmptyState title="No low stock items" message="Nothing is below reorder level right now." action={<Button onClick={() => nav('/stock')}>Open stock</Button>} />)
      : (
        <ListCard data-testid="staff-low-list">
          {lows.map((it, i) => {
            const cur = num(it.in_hand ?? it.current_stock), re = num(it.reorder_level)
            const crit = re > 0 && cur <= re * 0.5
            const Icon = crit ? CircleAlert : AlertTriangle
            return (
              <li key={`${it.name}-${i}`} className="flex min-h-14 items-center gap-3 py-2 pr-1 pl-4" data-testid="staff-low-row">
                <Icon className={clsx('size-5 shrink-0', crit ? 'text-error' : 'text-warning')} />
                <RowText wrap title={it.name ?? '—'} sub={`${formatStockQtyNumber(cur)} / ${formatStockQtyNumber(re)} ${it.unit ?? ''}`} />
                <Button small variant="ghost" className="shrink-0 px-3" onClick={() => nav('/staff/low-stock')}>Inform owner</Button>
              </li>
            )
          })}
        </ListCard>
      )
  } else {
    body = pq.isLoading ? <SkeletonList rows={10} />
      : pq.isError ? <ErrorState message="Could not load purchase history" onRetry={() => void pq.refetch()} />
      : rows.length === 0 ? (searching ? noMatch : <EmptyState title="No purchase orders in this period" message="Try another period tab, or refresh to check again." action={<Button onClick={() => void pq.refetch()}>Refresh</Button>} />)
      : (
        <div data-testid="staff-history-list" className="overflow-hidden rounded-2xl border border-border bg-card [&>button:last-child]:border-b-0">
          {grouped.map((e, i) => e.kind === 'header'
            ? <p key={`h${i}`} className="bg-surface2 px-4 py-1.5 text-xs font-bold tracking-wide text-muted uppercase">{e.label}</p>
            : <StaffRow key={e.purchase.id} p={e.purchase} onOpen={() => nav(`/staff/purchase-history/${e.purchase.id}`)} />)}
        </div>
      )
  }

  const lowLabel = lowQ.data ? `Low stock (${lowQ.data.length})` : 'Low stock'
  return (
    <div data-testid="staff-history-page" className="mx-auto max-w-4xl">
      <PageHeader title="Purchase orders" />
      <div role="tablist" className="mb-3 flex gap-1 rounded-xl bg-surface2 p-1">
        {[...PERIODS.map(([k, l]) => [k, l] as [Period | 'low', string]), ['low', lowLabel] as [Period | 'low', string]].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={clsx('min-h-10 flex-auto rounded-lg px-1.5 text-sm font-semibold whitespace-nowrap active:opacity-80', tab === k ? 'bg-card text-text shadow-sm' : 'text-body')}>{l}</button>
        ))}
      </div>
      <SearchField className="mb-3" label="Search" value={text} onChange={(v) => (v ? setText(v) : clearSearch())} placeholder={tab === 'low' ? 'Search low stock items…' : 'Search supplier, ID, items…'} />
      <div className="chip-row mb-3">
        {tab === 'low' ? (
          <>
            <Chip selected={!critical} onClick={() => setCritical(false)}>All low</Chip>
            <Chip selected={critical} onClick={() => setCritical(true)}>Critical</Chip>
          </>
        ) : (
          <>
            <Chip selected={status === 'all'} onClick={() => setStatus('all')}>All</Chip>
            <Chip selected={status === 'pending'} onClick={() => setStatus('pending')}>Undelivered</Chip>
            <Chip selected={status === 'delivered'} onClick={() => setStatus('delivered')}>Delivered</Chip>
          </>
        )}
      </div>
      {body}
    </div>
  )
}

function StaffRow({ p, onOpen }: { p: TradePurchase; onOpen: () => void }) {
  const headline = purchaseItemHeadline(p)
  const pack = purchasePackSummary(p)
  const st = statusOf(p)
  const c = PURCHASE_STATUS_COLOR[st]
  const broker = (p.brokerName ?? '').trim()
  return (
    <button type="button" onClick={onOpen} data-testid="staff-history-row" className="block w-full border-b border-border px-4 py-3 text-left hover:bg-surface2 active:bg-surface2">
      <p className="truncate text-[15px] font-semibold text-text">{p.supplierName ?? 'Supplier'}</p>
      {headline && <p className="truncate text-sm text-body">{headline}</p>}
      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-sm text-muted">
        {pack && <><span className="font-semibold text-text">{pack}</span><span>·</span></>}
        <span>{p.humanId}</span>
        {broker && <><span>·</span><span className="truncate">{broker}</span></>}
      </p>
      <p className="mt-1.5 flex items-center gap-1.5">
        <span className="rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{ color: c, background: `${c}1f` }}>{PURCHASE_STATUS_LABEL[st]}</span>
        <DeliveryBadge status={deliveryOf(p)} compact />
      </p>
    </button>
  )
}
