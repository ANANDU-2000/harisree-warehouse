/** Shared home widgets: HomePeriodFilterRow + custom range, and home_warehouse_activity_row.dart (compact row, detail row, detail sheet). */
import { useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { CircleDashed, Hammer, Package, PackageOpen, ShoppingBag, ShoppingCart, TriangleAlert, Truck, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { canSeeMoney } from '@/auth/permissions'
import { useSession } from '@/auth/session'
import { listTradePurchases } from '@/features/purchase/api'
import { Button, Input, Sheet } from '@/ui'
import { buildWarehouseActivity, deliveryUnitsLabel, dmy, humanDate, isPurchaseDelivery, staffPurchaseLogs, stockAuditRecent, type HomeActivityItem } from './activityFeed'
import { HOME_PERIODS, homeApiRange, homeInr, homePeriodRange, useHomePeriod, ymd, type CustomRange, type HomePeriod } from './homeData'

type Obj = Record<string, unknown>

export const activityTitle = (p: HomePeriod) =>
  ({ today: 'Recent activity (today)', week: 'Recent activity (week)', month: 'Recent activity (month)', year: 'Recent activity (year)', allTime: 'Recent activity (all time)', custom: 'Recent activity (custom range)' })[p]

/**
 * homeRecentActivityFeedProvider (full=false: bundled purchases, 15 items) and homeWarehouseActivityFullProvider
 * (full=true: GET trade-purchases limit 60 for the period + staff purchase logs, 200 items). Both add /stock/audit/recent.
 */
export function useWarehouseActivity(bid: string, opts: { full: boolean; bundled?: Obj[] | null; enabled?: boolean }) {
  const { period, custom } = useHomePeriod()
  const { from, to } = homeApiRange(period, custom)
  return useQuery<HomeActivityItem[]>({
    queryKey: ['home', bid, 'activity', opts.full ? 'full' : 'card', from, to, opts.full ? 0 : (opts.bundled?.length ?? -1)],
    enabled: !!bid && (opts.enabled ?? true),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
    queryFn: async ({ signal }) => {
      const [purchases, audits, staff] = await Promise.all([
        opts.full || !opts.bundled?.length
          ? listTradePurchases(bid, { limit: opts.full ? 60 : 15, status: 'all', purchaseFrom: from, purchaseTo: to, signal })
          : Promise.resolve(opts.bundled as Obj[]),
        stockAuditRecent(bid, signal),
        opts.full ? staffPurchaseLogs(bid, signal) : Promise.resolve([] as Obj[]),
      ])
      return buildWarehouseActivity(purchases, audits, staff, homePeriodRange(period, new Date(), custom), opts.full ? 200 : 15)
    },
  })
}

export function PeriodFilterRow({ sticky = true }: { sticky?: boolean }) {
  const { period, custom, set } = useHomePeriod()
  const [open, setOpen] = useState(false)
  return (
    <>
      <div role="group" aria-label="Period" className={clsx('chip-row bg-bg py-2', sticky && 'sticky top-14 z-10 md:top-0')}>
        {HOME_PERIODS.map(([k, label]) => (
          <button key={k} type="button" aria-pressed={period === k} onClick={() => (k === 'custom' ? setOpen(true) : set(k))}
            className={clsx('h-10 rounded-full border-2 px-4 text-base font-bold', period === k ? 'border-primary-edge bg-primary text-white' : 'border-border bg-card text-text')}>
            {k === 'custom' && period === 'custom' && custom ? `${ymd(custom.start)} – ${ymd(custom.endInclusive)}` : label}
          </button>
        ))}
      </div>
      <CustomRangeSheet open={open} onClose={() => setOpen(false)} initial={custom} onApply={(r) => { set('custom', r); setOpen(false) }} />
    </>
  )
}

function CustomRangeSheet({ open, onClose, initial, onApply }: { open: boolean; onClose: () => void; initial: CustomRange | null; onApply: (r: CustomRange) => void }) {
  const now = new Date()
  const [a, setA] = useState(ymd(initial?.start ?? new Date(now.getFullYear(), now.getMonth(), 1)))
  const [b, setB] = useState(ymd(initial?.endInclusive ?? now))
  const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return y && m && d ? new Date(y, m - 1, d) : null }
  const sa = parse(a), sb = parse(b)
  const bad = !sa || !sb || sa > sb
  return (
    <Sheet open={open} onClose={onClose} title="Custom range" footer={<Button block disabled={bad} onClick={() => !bad && onApply({ start: sa!, endInclusive: sb! })}>Apply</Button>}>
      <div className="grid grid-cols-2 gap-3">
        <Input label="From" type="date" value={a} onChange={(e) => setA(e.target.value)} />
        <Input label="To" type="date" value={b} onChange={(e) => setB(e.target.value)} error={sa && sb && sa > sb ? 'End must be on or after start' : undefined} />
      </div>
    </Sheet>
  )
}

/* ---- rows ---- */
function kindIcon(kind: string): LucideIcon {
  switch (kind) {
    case 'purchase': case 'purchase_added': case 'trade_purchase': return ShoppingCart
    case 'delivery_verified': return Truck
    case 'stock_quick_purchase': return ShoppingCart
    case 'stock': case 'stock_updated': case 'stock_change': case 'stock_adjustment': case 'physical_count': return Package
    case 'stock_correction': case 'correction': return Hammer
    case 'opening_stock': case 'opening_stock_set': return PackageOpen
    case 'reorder': case 'reorder_created': return ShoppingBag
    case 'low_stock': case 'alert': return TriangleAlert
    default: return CircleDashed
  }
}
const kindColor = (kind: string) =>
  kind === 'purchase' || kind === 'stock_quick_purchase' ? 'text-primary bg-primary-soft'
    : kind === 'delivery_verified' ? 'text-success bg-success-bg'
      : ['stock', 'physical_count', 'stock_correction', 'correction'].includes(kind) ? 'text-info bg-info-bg' : 'text-body bg-surface2'

function useShowMoney() {
  const role = useSession((s) => s.business?.role)
  const sa = useSession((s) => s.profile?.is_super_admin ?? false)
  return role ? canSeeMoney(role, sa) : false
}

/** openHomeActivityItem */
export function useOpenActivity() {
  const navigate = useNavigate()
  return (i: HomeActivityItem) => {
    if (!i.routeId) return
    void navigate(isPurchaseDelivery(i) || i.kind === 'purchase' ? `/purchase/detail/${i.routeId}` : `/catalog/item/${i.routeId}`)
  }
}

export function ActivityDetailSheet({ item, onClose }: { item: HomeActivityItem | null; onClose: () => void }) {
  const showMoney = useShowMoney()
  const open = useOpenActivity()
  if (!item) return null
  const entered = item.createdBy ?? item.actor
  const line = (label: string, value: string, cls?: string) => (
    <div className="flex gap-3 py-1"><span className="w-[100px] shrink-0 text-sm font-semibold text-muted">{label}</span><span className={clsx('flex-1 font-semibold text-text', cls)}>{value}</span></div>
  )
  return (
    <Sheet open onClose={onClose} title={item.humanId ?? item.title}
      footer={<Button block onClick={() => { onClose(); open(item) }}>Open full record</Button>}>
      <div data-testid="activity-detail">
        <p className="mb-2 text-sm text-muted">{humanDate(item.at)}</p>
        {item.supplierName?.trim() && line('Supplier', item.supplierName.trim())}
        {item.unitsLine && line('Quantity', item.unitsLine)}
        {entered && line('Entered by', entered)}
        {item.verifiedBy ? line('Verified by', item.verifiedBy, 'text-success') : isPurchaseDelivery(item) ? line('Verified by', 'Not recorded yet', 'text-body') : null}
        {showMoney && item.amountInr != null && item.amountInr > 0 && line('Bill total', homeInr(item.amountInr))}
      </div>
    </Sheet>
  )
}

/** WarehouseActivityCompactRow (home card). */
export function ActivityCompactRow({ item, onTap }: { item: HomeActivityItem; onTap: () => void }) {
  const Icon = kindIcon(item.kind)
  const bill = item.humanId?.trim()
  const title = bill && isPurchaseDelivery(item) ? bill : item.title
  const entered = item.createdBy ?? item.actor
  const sub = [
    isPurchaseDelivery(item) && item.unitsLine ? item.unitsLine : item.subtitle,
    entered ? `Entered by ${entered}` : '',
    item.verifiedBy ? `Verified by ${item.verifiedBy}` : '',
    humanDate(item.at),
  ].filter(Boolean).join(' · ')
  return (
    <button type="button" onClick={onTap} className="flex w-full items-center gap-3 py-2 text-left" data-testid="activity-row">
      <span className="story-ring shrink-0 !p-[2px]"><span className={clsx('grid size-10 place-items-center rounded-full border-2 border-card', kindColor(item.kind))}><Icon className="size-[18px]" /></span></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-bold text-text">{title}</span>
        <span className="line-clamp-2 text-sm text-muted">{sub}</span>
      </span>
      <span aria-hidden className="shrink-0 text-xl leading-none tracking-widest text-text">···</span>
    </button>
  )
}

/** WarehouseActivityDetailRow (full page): delivery 3-column layout or generic layout. Tap = sheet, long-press/context-menu = open. */
export function ActivityDetailRow({ item, onTap }: { item: HomeActivityItem; onTap: () => void }) {
  const showMoney = useShowMoney()
  const open = useOpenActivity()
  const tappable = !!item.routeId
  const entered = item.createdBy ?? item.actor
  let body
  if (isPurchaseDelivery(item)) {
    const verifier = item.verifiedBy?.trim() ?? ''
    body = (
      <div className="flex items-start gap-2">
        <div className="min-w-0 basis-[34%]">
          <p className="truncate font-extrabold text-text">{item.humanId?.trim() || item.title}</p>
          <p className="text-sm text-muted">{dmy(item.at)}</p>
          {entered && <p className="truncate text-sm text-body">{`Entered: ${entered}`}</p>}
          {item.supplierName?.trim() && <p className="truncate text-sm text-body">{item.supplierName.trim()}</p>}
        </div>
        <div className="flex min-w-0 basis-[38%] flex-col items-center text-center">
          <Truck className="size-[18px] text-success" />
          <p className="line-clamp-3 text-sm font-bold text-text">{deliveryUnitsLabel(item.unitsLine, item.qtyChange)}</p>
        </div>
        <div className="flex min-w-0 basis-[28%] flex-col items-end text-right">
          <p className="text-xs font-semibold text-muted">Verified by</p>
          <p className={clsx('line-clamp-2 text-sm font-bold', verifier ? 'text-success' : 'text-body')}>{verifier || '—'}</p>
          {showMoney && item.amountInr != null && item.amountInr > 0 && <p className="text-sm font-bold text-text">{homeInr(item.amountInr)}</p>}
        </div>
      </div>
    )
  } else {
    const Icon = kindIcon(item.kind)
    const meta = [item.unitsLine || item.qtyChange || '', entered ?? '', humanDate(item.at)].filter(Boolean).join(' · ')
    body = (
      <div className="flex items-start gap-3">
        <span className={clsx('grid size-9 shrink-0 place-items-center rounded-full', kindColor(item.kind))}><Icon className="size-[18px]" /></span>
        <div className="min-w-0 flex-1">
          <p className="font-extrabold text-text">{item.title}</p>
          {item.subtitle && <p className="line-clamp-2 text-sm text-body">{item.subtitle}</p>}
          {meta && <p className="text-sm text-muted">{meta}</p>}
        </div>
      </div>
    )
  }
  return (
    <div role={tappable ? 'button' : undefined} tabIndex={tappable ? 0 : undefined} data-testid="activity-row"
      onClick={tappable ? onTap : undefined}
      onKeyDown={tappable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTap() } } : undefined}
      onContextMenu={tappable ? (e) => { e.preventDefault(); open(item) } : undefined}
      className={clsx('px-3 py-3', tappable && 'cursor-pointer hover:bg-surface2')}>
      {body}
    </div>
  )
}

export function ActivityTableHeader() {
  return (
    <div className="flex gap-2 bg-surface2 px-3 py-2 text-xs font-bold tracking-wide text-muted uppercase">
      <span className="basis-[34%]">Bill · Entered by</span><span className="basis-[38%] text-center">Qty · Bags · Tins</span><span className="basis-[28%] text-right">Verified by</span>
    </div>
  )
}
