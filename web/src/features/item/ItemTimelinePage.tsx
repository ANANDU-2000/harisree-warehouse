/** Port of catalog_item_timeline_page.dart (route /catalog/item/:itemId/timeline): purchases + stock audit events, newest first. */
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Package, ShoppingCart } from 'lucide-react'
import { useNavigate, useParams } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { fetchItemAudit } from './itemDetail'
import { fetchLedgerChunk } from './ledger'
import { buildTimelineEvents } from './itemLedger'
import { Button, EmptyState, ErrorState, SkeletonList } from '@/ui'

const dt = (d: Date) => {
  const h = d.getHours() % 12 || 12
  return `${d.getDate()} ${d.toLocaleString('en-US', { month: 'short' })} · ${h}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}

export default function ItemTimelinePage() {
  const { itemId = '' } = useParams()
  const bid = useBusinessId()
  const navigate = useNavigate()
  const back = () => void navigate(`/catalog/item/${itemId}`)
  const item = useQuery({ queryKey: ['catalog', bid, 'item', itemId], enabled: !!bid && !!itemId, queryFn: () => api<Record<string, unknown>>(bizPath(bid, `/catalog-items/${itemId}`)), retry: 1 })
  const audits = useQuery({ queryKey: ['stock', bid, 'item-audit', itemId], enabled: !!bid && !!itemId, queryFn: () => fetchItemAudit(bid, itemId), retry: 1 })
  const lines = useQuery({ queryKey: ['purchase', bid, 'item-lines', itemId], enabled: !!bid && !!itemId, queryFn: ({ signal }) => fetchLedgerChunk(bid, itemId, 0, [], signal).then((r) => r.rows), retry: 1 })
  const name = item.data ? String(item.data.name ?? 'Item') : 'Item'
  const loading = item.isLoading || audits.isLoading || lines.isLoading
  const failed = item.isError || audits.isError || lines.isError
  const retry = () => { void item.refetch(); void audits.refetch(); void lines.refetch() }
  const events = buildTimelineEvents(lines.data ?? [], audits.data ?? [])

  let body
  if (loading) body = <SkeletonList rows={5} />
  else if (failed) body = <ErrorState message="Could not load timeline. Check your connection, then retry." onRetry={retry} />
  else if (!events.length) body = <div data-testid="item-timeline-empty"><EmptyState title="No events recorded yet" message="Purchases and stock updates for this item will appear here." action={<Button variant="secondary" onClick={back}>Back to item</Button>} /></div>
  else body = (
    <ul data-testid="timeline-list" className="flex flex-col gap-2">
      {events.map((e, i) => {
        const tone = e.kind === 'purchase' ? 'text-success bg-success-bg' : e.negative ? 'text-error bg-error-bg' : 'text-info bg-info-bg'
        return (
          <li key={i} data-testid="timeline-event" className="flex items-start gap-3 rounded-2xl border border-border bg-card p-3">
            <span className={`grid size-9 shrink-0 place-items-center rounded-full ${tone}`}>{e.kind === 'purchase' ? <ShoppingCart className="size-[18px]" /> : <Package className="size-[18px]" />}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-muted">{dt(e.at)}</span>
              <span className="block text-sm font-bold text-text">{e.title}</span>
              {e.subtitle && <span className="block text-xs text-body">{e.subtitle}</span>}
            </span>
          </li>
        )
      })}
    </ul>
  )
  return (
    <div className="mx-auto w-full max-w-3xl pb-6" data-testid="item-timeline-page">
      <header className="flex items-center gap-1 pb-3">
        <button type="button" aria-label="Back" className="grid size-10 place-items-center rounded-full hover:bg-surface2" onClick={back}><ArrowLeft className="size-5" /></button>
        <h1 data-testid="timeline-title" className="min-w-0 flex-1 truncate text-lg font-extrabold text-text">{failed && !loading ? 'Timeline' : `${name} · Timeline`}</h1>
      </header>
      {body}
    </div>
  )
}
