/** Port of staff_pending_deliveries_page.dart (/staff/deliveries). */
import { ChevronRight } from '@/ui/icons'
import { Link, useNavigate } from 'react-router'
import { PageHeader, EmptyState, ErrorState, SkeletonList, Button, ListCard } from '@/ui'
import type { TradePurchase } from '@/features/purchase/domain/tradePurchase'
import { formatStockQtyNumber } from '@/features/stock/stockList'
import { bagsQtySummary, staffSectionsTotal, totalLineQty, useStaffDeliveries } from './staffDeliveries'

const dMon = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })

export function StaffDeliveryTile({ index, p }: { index: number; p: TradePurchase }) {
  const days = Math.floor((Date.now() - p.purchaseDate.getTime()) / 86_400_000)
  return (
    <Link to={`/staff/receive/${p.id}`} data-testid="staff-delivery-tile" aria-label={`Receive shipment ${p.humanId}`} className="flex min-h-18 items-center gap-3 px-4 py-3 hover:bg-surface2 active:bg-surface2">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-sm font-bold text-primary">{index}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] leading-5 font-semibold text-text">{p.supplierName?.trim() || 'Supplier'}</span>
        <span className="block text-sm text-body">{bagsQtySummary(p) || `${formatStockQtyNumber(totalLineQty(p))} qty`}</span>
        <span className="block text-sm text-muted">{p.humanId} · {dMon.format(p.purchaseDate)}{days > 0 ? ` · ${days}\u00a0${days === 1 ? 'day' : 'days'}` : ''}</span>
      </span>
      <span className="flex shrink-0 items-center gap-0.5 text-sm font-bold text-primary">Receive<ChevronRight className="size-4" /></span>
    </Link>
  )
}

function Section({ title, list, highlight }: { title: string; list: TradePurchase[]; highlight?: boolean }) {
  return (
    <section className="mb-4" data-testid="staff-delivery-section">
      <h2 className={`mb-2 text-[15px] font-bold ${highlight ? 'text-warning' : 'text-text'}`}>{title} ({list.length})</h2>
      <ListCard>{list.map((p, i) => <li key={p.id}><StaffDeliveryTile index={i + 1} p={p} /></li>)}</ListCard>
    </section>
  )
}

export default function StaffDeliveriesPage() {
  const nav = useNavigate()
  const q = useStaffDeliveries()
  const d = q.data
  const total = d ? staffSectionsTotal(d) : 0
  return (
    <div data-testid="staff-deliveries-page" className="mx-auto max-w-3xl">
      <PageHeader title={total > 0 ? `Pending deliveries (${total})` : 'Pending deliveries'} />
      {q.isLoading ? <SkeletonList rows={6} />
        : q.isError && !d ? <ErrorState message="Could not load pending deliveries. Check your connection, then retry." onRetry={() => void q.refetch()} />
        : !d || total === 0 ? <EmptyState title="No pending deliveries" message="New purchases show up here until they are received." action={<Button onClick={() => nav('/barcode/scan')}>Scan barcode</Button>} />
        : (
          <>
            {d.dispatched.length > 0 && <Section title="To receive" list={d.dispatched} />}
            {d.arrived.length > 0 && <Section title="Arrived" list={d.arrived} highlight />}
            {d.pendingVerification.length > 0 && <Section title="With the owner" list={d.pendingVerification} />}
          </>
        )}
    </div>
  )
}
