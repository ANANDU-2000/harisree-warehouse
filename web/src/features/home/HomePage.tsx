import { ChevronRight } from '@/ui/icons'
/**
 * Port of home/presentation/home_page.dart (owner dashboard). Staff never reach /home (route guard sends them to /staff/home),
 * so the non-dashboard HomeQuickActionsGrid branch is not reachable here.
 * Data: GET /reports/home-overview?compact&shell_bundle (one call: summary, unit totals, stock_in_hand, home_operational),
 * GET /stock/opening/missing, GET /notifications?kind=reorder_request&unread_only.
 */
import { useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { Bell, Clock, Cloud, CloudOff, PencilLine, Plus, RefreshCw, Truck, TriangleAlert } from '@/ui/icons'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { canSeeMoney, roleLabel } from '@/auth/permissions'
import { useBusinessId, useSession } from '@/auth/session'
import { localWipDraft } from '@/features/purchase/domain/purchaseDraft'
import type { HomeActivityItem } from './activityFeed'
import { useHomeOverviewRaw } from './useHomeOverview'
import { ActivityCompactRow, ActivityDetailSheet, PeriodFilterRow, activityTitle, useWarehouseActivity } from './activityUi'
import { useAlertSound } from '@/lib/useAlertSound'
import { Button, Sheet, Skeleton } from '@/ui'
import {
  homeInr, openingStockMissing, parseHomeOverview, periodLabel, pipelineBuckets,
  pipelinePending, refreshAgo, shortWarehouseName, unreadReorderRequests, useHomePeriod,
  type HomePeriod,
} from './homeData'


function useOnline() {
  const [on, setOn] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  useEffect(() => {
    const up = () => setOn(true), down = () => setOn(false)
    window.addEventListener('online', up); window.addEventListener('offline', down)
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down) }
  }, [])
  return on
}

export default function HomePage() {
  const bid = useBusinessId()
  const business = useSession((s) => s.business)
  const superAdmin = useSession((s) => s.profile?.is_super_admin ?? false)
  const navigate = useNavigate()
  const online = useOnline()
  const period = useHomePeriod((s) => s.period)
  const showMoney = business ? canSeeMoney(business.role, superAdmin) : false

  // 60s soft poll while visible (_setHomePollingActive); refetch on focus (resume refresh).
  const overview = useHomeOverviewRaw(bid, { poll: true })
  const dash = useMemo(() => (overview.data ? parseHomeOverview(overview.data) : undefined), [overview.data])
  const opening = useQuery({ queryKey: ['home', bid, 'opening-missing'], queryFn: () => openingStockMissing(bid), enabled: !!bid && overview.isSuccess, staleTime: 120_000 })
  const reorders = useQuery({ queryKey: ['home', bid, 'reorder-requests'], queryFn: () => unreadReorderRequests(bid), enabled: !!bid && overview.isSuccess, staleTime: 60_000 })
  const [statusOpen, setStatusOpen] = useState(false)
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t) }, [])

  const op = dash?.operational ?? null
  const counts = op?.stockStatusCounts ?? {}
  const low = (counts.low ?? 0) + (counts.critical ?? 0)
  const out = counts.out ?? 0
  let pending = pipelinePending(op?.deliveryPipeline)
  if (pending === 0) pending = dash?.pendingDeliveryCount ?? 0
  const lowCount = low + out
  const failure = !!overview.error || !!dash?.degraded
  const syncKind: 'live' | 'saved' | 'offline' = !online ? 'offline' : failure ? 'saved' : 'live'
  const syncLabel = { live: 'Live', saved: 'Showing saved data', offline: 'Offline' }[syncKind]
  const title = shortWarehouseName(business?.branding_title || business?.name || 'Warehouse')
  const role = business ? roleLabel(business.role, superAdmin).toUpperCase() : 'OWNER'
  const bell = op?.notificationsUnread ?? 0
  useAlertSound(op ? bell : undefined)
  const wip = bid ? localWipDraft(bid) : null
  const retry = () => { void overview.refetch(); void opening.refetch(); void reorders.refetch() }

  const stale = op?.deliveryPipeline ? pipelineBuckets(op.deliveryPipeline).stale : 0
  const pendingAmount = op?.deliveryPipeline ? pipelineBuckets(op.deliveryPipeline).pendingAmount : 0
  const reorderCount = reorders.data?.length ?? 0
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-3" data-testid="home-page">
      <h1 className="sr-only">{title}</h1>

      {/* Header card: brand, date, live status, one primary action */}
      <section className="flex flex-col gap-3 rounded-2xl bg-primary p-4 text-white">
        <div className="flex items-center gap-3">
          <img src="/brand/logo.webp" alt="" className="size-10 shrink-0 rounded-full bg-white object-cover" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-bold">{title}</p>
            <p className="truncate text-sm text-white/80">{`${today} · ${role}`}</p>
          </div>
        </div>
        <div className="flex items-center gap-2" data-testid="home-status-bar">
          <button type="button" className="flex min-h-10 min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setStatusOpen(true)}>
            {syncKind === 'offline' ? <CloudOff className="size-5" /> : <Cloud className="size-5" />}
            <span className="font-semibold">{syncLabel}</span>
            <span className="truncate text-sm text-white/80">{`· Updated ${refreshAgo(overview.dataUpdatedAt || null)}`}</span>
          </button>
          {syncKind !== 'live' && <Button small variant="secondary" icon={<RefreshCw className="size-4" />} onClick={retry}>Retry</Button>}
        </div>
        <button type="button" onClick={() => void navigate('/purchase/new')}
          className="flex min-h-12 items-center justify-center gap-2 rounded-[10px] bg-accent px-4 font-bold text-accent-ink active:scale-[0.98]">
          <Plus className="size-5" strokeWidth={2.25} />New purchase
        </button>
      </section>

      {/* ResumePurchaseDraftBanner */}
      {wip && (
        <button type="button" data-testid="home-resume-draft" onClick={() => void navigate('/purchase/new?resumeDraft=true')}
          className="flex items-center gap-3 rounded-xl border-2 border-primary-soft2 bg-primary-soft px-4 py-3 text-left">
          <PencilLine className="size-6 text-primary" />
          <span className="min-w-0 flex-1">
            <span className="block font-extrabold text-text">Resume purchase draft</span>
            <span className="block text-sm text-body">{wip.subtitle}</span>
          </span>
        </button>
      )}

      {/* HomeSessionDataBanner */}
      {dash && (failure || (dash.purchaseCount === 0 && overview.isError)) && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-warning-bg px-3 py-2" data-testid="home-data-banner">
          <p className="flex-1 text-sm font-semibold text-warning">{dash.degraded ? 'Showing saved data — pull to refresh when online.' : 'Could not load live totals — check connection and retry.'}</p>
          <Button small variant="secondary" onClick={retry}>Retry</Button>
        </div>
      )}

      <PeriodFilterRow sticky={false} />

      {!dash ? (
        overview.isError ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-6 text-center">
            <p className="font-bold text-text">Could not load live totals — check connection and retry.</p>
            <Button onClick={retry}>Retry</Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading dashboard">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-[88px] rounded-xl" />)}
          </div>
        )
      ) : (
        <>
          <ControlCenter dash={dash} period={period} showMoney={showMoney} />

          <section className="flex flex-col gap-1.5">
            <h2 className="px-1 text-[15px] font-semibold text-text">Needs attention</h2>
            <div className="overflow-hidden rounded-xl border border-border bg-card" data-testid="home-kpis">
              <Kpi icon={<TriangleAlert />} tint="bg-error-bg text-error" label="Low stock" value={String(lowCount)} sub={out > 0 ? `Below reorder ${low} · Out ${out}` : lowCount > 0 ? 'Below reorder level' : 'All stocked'} accent={lowCount > 0} onClick={() => void navigate('/stock/low-stock')} />
              <Kpi icon={<Truck />} tint="bg-warning-bg text-warning" label="Pending delivery" value={String(pending)}
                sub={pending > 0 ? (showMoney && pendingAmount >= 0.01 ? `${homeInr(pendingAmount)} pending` : 'Needs action') : 'All clear'} accent={pending > 0} onClick={() => void navigate('/purchase?filter=pending_delivery')} />
              {stale > 0 && <Kpi icon={<Clock />} tint="bg-warning-bg text-warning" label="Stale delivery" value={String(stale)} sub="Over 30 days, cancel or close" accent onClick={() => void navigate('/purchase?filter=delivery_stale')} />}
              {reorderCount > 0 && <Kpi icon={<Bell />} tint="bg-info-bg text-info" label="Reorder requests" value={String(reorderCount)} sub="From staff" onClick={() => void navigate('/notifications')} />}
            </div>
          </section>

          <ActivityFeed bid={bid} period={period} bundled={op?.recentTradePurchases ?? null} go={(r) => void navigate(r)} />
        </>
      )}

      <Sheet open={statusOpen} onClose={() => setStatusOpen(false)} title="Stock status">
        <div className="flex flex-col gap-2" data-testid="home-stock-status">
          <p className="text-sm text-muted">Need attention = below reorder + out of stock</p>
          {([
            ['Need attention', op ? (counts.low ?? 0) + (counts.critical ?? 0) + (counts.out ?? 0) : 0, '/stock/low-stock'],
            ['Staff reorder requests', reorders.data?.length ?? 0, '/notifications'],
            ['Pending delivery', Math.max(op?.warehouseAlerts.pendingDeliveries ?? 0, pipelinePending(op?.deliveryPipeline)), '/purchase?filter=pending_delivery'],
            ['Missing barcode labels', op?.warehouseAlerts.missingBarcode ?? 0, '/stock/missing-barcodes'],
            ['Stock mismatch', op?.warehouseAlerts.pendingVerifications ?? 0, '/reports'],
          ] as [string, number, string][]).map(([label, n, route]) => (
            <button key={label} type="button" onClick={() => { setStatusOpen(false); void navigate(route) }}
              className="flex min-h-12 items-center justify-between rounded-md border border-border px-3 text-left hover:bg-surface2">
              <span className="font-semibold text-text">{label}</span>
              <span className={clsx('rounded-full px-2.5 py-0.5 font-black', n > 0 ? 'bg-error-bg text-error' : 'bg-surface2 text-body')}>{n > 999 ? '999+' : n}</span>
            </button>
          ))}
        </div>
      </Sheet>

    </div>
  )
}

function Kpi({ label, value, sub, onClick, accent, icon, tint }: { label: string; value: string; sub: string; onClick: () => void; accent?: boolean; secondary?: boolean; icon?: ReactNode; tint?: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={`kpi-${label}`}
      className="flex min-h-16 w-full items-center gap-3 border-b border-border px-3.5 text-left last:border-0 active:bg-surface2">
      {icon && <span className={clsx('grid size-10 shrink-0 place-items-center rounded-full [&>svg]:size-5', tint)}>{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold text-text">{label}</span>
        <span className="line-clamp-1 text-sm text-muted">{sub}</span>
      </span>
      <span className={clsx('text-xl font-bold', accent ? 'text-error' : 'text-text')} data-testid="kpi-value">{value}</span>
      <ChevronRight className="size-5 shrink-0 text-muted" />
    </button>
  )
}

function Card({ children, testId }: { children: ReactNode; testId?: string }) {
  return <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5 shadow-sm backdrop-blur-xl" data-testid={testId}>{children}</section>
}

/** home_purchase_control_center.dart */
function ControlCenter({ dash, period, showMoney }: { dash: ReturnType<typeof parseHomeOverview>; period: HomePeriod; showMoney: boolean }) {
  const units: string[] = []
  const q = (n: number) => (Math.abs(n) < 0.001 ? '' : Number.isInteger(n) ? String(n) : n.toFixed(1))
  if (dash.totalBags > 0.001) units.push(`${q(dash.totalBags)} bags`)
  if (dash.totalKg > 0.001) units.push(`${q(dash.totalKg)} KG`)
  if (dash.totalBoxes > 0.001) units.push(`${q(dash.totalBoxes)} boxes`)
  if (dash.totalTins > 0.001) units.push(`${q(dash.totalTins)} tins`)
  const bills = `${dash.purchaseCount} ${dash.purchaseCount === 1 ? 'bill' : 'bills'}`
  const sup = dash.supplierCount > 0 ? ` · ${dash.supplierCount} ${dash.supplierCount === 1 ? 'supplier' : 'suppliers'}` : ''
  return (
    <section data-testid="home-control-center" className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4">
      <p className="text-sm font-semibold text-muted">{`Purchases (${periodLabel(period)})`}</p>
      {showMoney && <p className="text-[28px] leading-tight font-bold tracking-tight text-text" data-testid="home-total-purchase">{homeInr(dash.totalPurchase)}</p>}
      <p className="text-sm text-body">{`${bills}${sup}`}</p>
      {units.length > 0 && <p className="text-sm font-semibold text-text" data-testid="home-units">{units.join(' · ')}</p>}
    </section>
  )
}

/** home_warehouse_activity_feed.dart (maxRows 5; homeRecentActivityFeedProvider: bundled purchases + stock audit). */
function ActivityFeed({ bid, period, bundled, go }: { bid: string; period: HomePeriod; bundled: Record<string, unknown>[] | null; go: (r: string) => void }) {
  const [sheet, setSheet] = useState<HomeActivityItem | null>(null)
  const q = useWarehouseActivity(bid, { full: false, bundled })
  const cap = 5
  const rows = q.data ?? []
  const visible = rows.slice(0, cap)
  return (
    <Card testId="home-activity">
      <div className="flex items-center justify-between gap-2">
        <div><p className="text-lg font-extrabold text-text">{activityTitle(period)}</p>{rows.length > 0 && <p className="text-sm text-muted">{`${rows.length} events in period`}</p>}</div>
        <button type="button" className="min-h-11 px-2 font-bold text-primary" onClick={() => go('/home/activity')}>View all</button>
      </div>
      {q.isError && !q.data ? (
        <div className="py-3 text-center"><p className="font-bold text-text">Activity unavailable</p><p className="text-sm text-muted">Check your connection, then retry.</p>
          <Button small variant="secondary" className="mt-2" onClick={() => void q.refetch()}>Retry</Button></div>
      ) : q.isPending ? (
        <div className="flex flex-col gap-2 py-2"><Skeleton className="h-6" /><Skeleton className="h-6" /><Skeleton className="h-6" /></div>
      ) : rows.length === 0 ? (
        <div className="py-3 text-center"><p className="font-bold text-text">No activity in this period</p><p className="text-sm text-muted">Stock updates and purchases will appear here.</p></div>
      ) : (
        <div className="divide-y divide-border">{visible.map((a, i) => <ActivityCompactRow key={`${a.routeId ?? ''}-${a.at.getTime()}-${i}`} item={a} onTap={() => setSheet(a)} />)}</div>
      )}
      <ActivityDetailSheet item={sheet} onClose={() => setSheet(null)} />
    </Card>
  )
}
