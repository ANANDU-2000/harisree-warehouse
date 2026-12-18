/** Port of staff_pending_deliveries_page.dart (/staff/deliveries). */
import { ChevronRight, QrCode } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { PageHeader, EmptyState, ErrorState, SkeletonList, Card, Button } from '@/ui'
import type { TradePurchase } from '@/features/purchase/domain/tradePurchase'
import { formatStockQtyNumber } from '@/features/stock/stockList'
import { bagsQtySummary, staffSectionsTotal, totalLineQty, useStaffDeliveries } from './staffDeliveries'

const dMon = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })

export function StaffDeliveryTile({ index, p }: { index: number; p: TradePurchase }) {
  const days = Math.floor((Date.now() - p.purchaseDate.getTime()) / 86_400_000)
  return (
    <Link to={`/staff/receive/${p.id}`} data-testid="staff-delivery-tile" aria-label={`Receive shipment ${p.humanId}`}>
      <Card className="flex items-center gap-3 p-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft font-extrabold text-primary">{index}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-extrabold text-text">{p.supplierName?.trim() || 'Supplier'}</span>
          <span className="block truncate text-body">
            {p.humanId} · {dMon.format(p.purchaseDate)}{days > 0 ? ` · ${days} d pending` : ''} · {formatStockQtyNumber(totalLineQty(p))} qty
          </span>
          <span className="block truncate text-muted">{bagsQtySummary(p)}</span>
        </span>
        <span className="flex shrink-0 flex-col items-center font-extrabold text-primary">Receive<ChevronRight className="size-5" /></span>
      </Card>
    </Link>
  )
}

function Section({ title, list, highlight }: { title: string; list: TradePurchase[]; highlight?: boolean }) {
  return (
    <section className="mb-4" data-testid="staff-delivery-section">
      <h2 className={`mb-2 text-lg font-extrabold ${highlight ? 'text-warning' : 'text-text'}`}>{title} ({list.length})</h2>
      <div className="flex flex-col gap-2">{list.map((p, i) => <StaffDeliveryTile key={p.id} index={i + 1} p={p} />)}</div>
    </section>
  )
}

export default function StaffDeliveriesPage() {
  const nav = useNavigate()
  const q = useStaffDeliveries()
  const d = q.data
  const total = d ? staffSectionsTotal(d) : 0
  const scan = <Button small variant="ghost" icon={<QrCode className="size-4" />} onClick={() => nav('/barcode/scan')}>Scan</Button>
  return (
    <div data-testid="staff-deliveries-page">
      <PageHeader title={total > 0 ? `Pending deliveries (${total})` : 'Pending deliveries'} actions={scan} />
      {q.isLoading ? <SkeletonList rows={6} />
        : q.isError && !d ? <ErrorState message="Could not load pending deliveries. Check your connection, then retry." onRetry={() => void q.refetch()} />
        : !d || total === 0 ? <EmptyState title="No pending deliveries" message="When a purchase is dispatched, it shows up here to receive." action={<Button onClick={() => nav('/barcode/scan')}>Scan barcode</Button>} />
        : (
          <>
            {d.dispatched.length > 0 && <Section title="Dispatched" list={d.dispatched} />}
            {d.arrived.length > 0 && <Section title="Arrived" list={d.arrived} highlight />}
            {d.pendingVerification.length > 0 && <Section title="Pending verification" list={d.pendingVerification} />}
          </>
        )}
    </div>
  )
}
