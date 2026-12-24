/**
 * Port of home/presentation/home_page.dart (owner dashboard). Staff never reach /home (route guard sends them to /staff/home),
 * so the non-dashboard HomeQuickActionsGrid branch is not reachable here.
 * Data: GET /reports/home-overview?compact&shell_bundle (one call: summary, unit totals, stock_in_hand, home_operational),
 * GET /stock/opening/missing, GET /notifications?kind=reorder_request&unread_only.
 */
import { useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { Bell, ClipboardList, Clock, PackageCheck, PencilLine, Plus, RefreshCw, Truck, TriangleAlert } from '@/ui/icons'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import type { StockSummary } from '@/features/reports/StockReport'
import { canSeeMoney } from '@/auth/permissions'
import { StockTotals } from '@/features/stock/StockTotals'
import { useBusinessId, useSession } from '@/auth/session'
import { localWipDraft } from '@/features/purchase/domain/purchaseDraft'
import type { HomeActivityItem } from './activityFeed'
import { useHomeOverviewRaw } from './useHomeOverview'
import { ActivityCompactRow, ActivityDetailSheet, PeriodFilterRow, activityTitle, useWarehouseActivity } from './activityUi'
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
  const counted = useQuery({ queryKey: ['stock', bid, 'count-summary', 'today'], queryFn: ({ signal }) => api<StockSummary>(bizPath(bid!, '/stock/physical-counts/summary'), { signal }), enabled: !!bid && overview.isSuccess, staleTime: 30_000 })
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
  const wip = bid ? localWipDraft(bid) : null
  const retry = () => { void overview.refetch(); void opening.refetch(); void reorders.refetch() }

  const stale = op?.deliveryPipeline ? pipelineBuckets(op.deliveryPipeline).stale : 0
  const reorderCount = reorders.data?.length ?? 0

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-2.5" data-testid="home-page">
      <h1 className="sr-only">{title}</h1>

      {/* Slim header: brand mark + name left, live dot + updated text right */}
      <header className="flex items-center gap-2" data-testid="home-status-bar">
        <img src="/brand/logo.webp" alt="" className="size-7 shrink-0 rounded-full bg-card object-cover" />
        <p className="min-w-0 flex-1 truncate text-[15px] font-bold text-text">{title}</p>
        <button type="button" className="flex min-h-9 min-w-0 items-center gap-1.5 text-left text-xs text-muted" onClick={() => setStatusOpen(true)}>
          <span className={clsx('size-2 shrink-0 rounded-full', syncKind === 'live' ? 'bg-success' : syncKind === 'saved' ? 'bg-warning' : 'bg-error')} aria-hidden />
          <span className="font-semibold text-text">{syncLabel}</span>
          <span className="truncate">{`· Updated ${refreshAgo(overview.dataUpdatedAt || null)}`}</span>
        </button>
        {syncKind !== 'live' && <button type="button" aria-label="Retry" onClick={retry} className="grid size-9 place-items-center text-primary"><RefreshCw className="size-4" /></button>}
      </header>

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
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border-strong bg-white text-text px-3 py-2" data-testid="home-data-banner">
          <p className="flex-1 text-sm font-semibold text-warning">{dash.degraded ? 'Showing saved data — pull to refresh when online.' : 'Could not load live totals — check connection and retry.'}</p>
          <Button small variant="secondary" onClick={retry}>Retry</Button>
        </div>
      )}

      <StockTotals bid={bid} to="/stock" />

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
            <h2 className="px-0.5 text-[13px] font-semibold text-muted">Needs attention</h2>
            <div className="grid grid-cols-2 gap-2 tablet:grid-cols-3" data-testid="home-kpis">
              <Kpi icon={<TriangleAlert />} tint="bg-error-bg text-error" label="Low stock" text="Low or out" value={String(lowCount)} accent={lowCount > 0} onClick={() => void navigate('/stock/low-stock')} />
              <Kpi icon={<Truck />} tint="bg-warning-bg text-warning" label="Pending delivery" text="To receive" value={String(pending)} accent={pending > 0} onClick={() => void navigate('/purchase?filter=pending_delivery')} />
              <Kpi icon={<Clock />} tint="bg-warning-bg text-warning" label="Stale delivery" text="Late delivery" value={String(stale)} accent={stale > 0} onClick={() => void navigate('/purchase?filter=delivery_stale')} />
              <Kpi icon={<Bell />} tint="bg-info-bg text-info" label="Reorder" text="Reorder requests" value={String(reorderCount)} onClick={() => void navigate('/notifications')} />
              <Kpi icon={<PackageCheck />} tint="bg-success-bg text-success" label="Sold today" value={counted.data ? String(counted.data.items_sold) : '–'} onClick={() => void navigate('/reports?tab=stock&period=today&show=sold')} />
              <Kpi icon={<ClipboardList />} tint="bg-info-bg text-info" label="Not counted" text="Not checked today" value={counted.data ? String(counted.data.items_not_counted) : '–'} onClick={() => void navigate('/reports?tab=stock&period=today&show=uncounted')} />
            </div>
            <button type="button" onClick={() => void navigate('/purchase/new')}
              className="mt-1 flex min-h-11 items-center justify-center gap-2 rounded-[10px] bg-primary px-4 text-sm font-bold text-white active:scale-[0.98] tablet:hidden">
              <Plus className="size-4" strokeWidth={2.25} />New purchase
            </button>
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

function Kpi({ label, text, value, onClick, accent, icon, tint }: { label: string; text?: string; value: string; onClick: () => void; accent?: boolean; icon?: ReactNode; tint?: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={`kpi-${label}`}
      className="flex min-h-16 min-w-0 items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-2 text-left hover:border-primary active:bg-surface2">
      {icon && <span className={clsx('grid size-10 shrink-0 place-items-center rounded-full [&>svg]:size-5', tint)}>{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className={clsx('block text-2xl leading-7 font-bold', accent ? 'text-error' : 'text-text')} data-testid="kpi-value">{value}</span>
        <span className="block text-[13px] leading-4 font-semibold text-body">{text ?? label}</span>
      </span>
    </button>
  )
}

function Card({ children, testId }: { children: ReactNode; testId?: string }) {
  return <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3 shadow-sm" data-testid={testId}>{children}</section>
}

/** One compact summary strip: purchases, bills, units in 3 columns. */
function ControlCenter({ dash, period, showMoney }: { dash: ReturnType<typeof parseHomeOverview>; period: HomePeriod; showMoney: boolean }) {
  const units: string[] = []
  const q = (n: number) => (Math.abs(n) < 0.001 ? '' : Number.isInteger(n) ? String(n) : n.toFixed(1))
  if (dash.totalBags > 0.001) units.push(`${q(dash.totalBags)} bags`)
  if (dash.totalKg > 0.001) units.push(`${q(dash.totalKg)} KG`)
  if (dash.totalBoxes > 0.001) units.push(`${q(dash.totalBoxes)} boxes`)
  if (dash.totalTins > 0.001) units.push(`${q(dash.totalTins)} tins`)
  const bills = `${dash.purchaseCount} ${dash.purchaseCount === 1 ? 'bill' : 'bills'}`
  return (
    <section data-testid="home-control-center" className={clsx('grid divide-x', showMoney ? 'grid-cols-[1.35fr_0.75fr_1fr]' : 'grid-cols-2', 'divide-border rounded-xl border border-border bg-card py-2')}>
      {showMoney && <div className="min-w-0 px-3"><p className="truncate text-xs font-semibold text-muted">{`Purchases (${periodLabel(period)})`}</p>
        <p className="truncate text-base font-bold text-text tablet:text-xl" data-testid="home-total-purchase">{homeInr(dash.totalPurchase)}</p></div>}
      <div className="min-w-0 px-3"><p className="text-xs font-semibold text-muted">{showMoney ? 'Bills' : `Bills (${periodLabel(period)})`}</p><p className="truncate text-base font-bold text-text tablet:text-xl">{bills}</p></div>
      <div className="min-w-0 px-3"><p className="text-xs font-semibold text-muted">Bought</p><p className="text-base leading-6 font-bold whitespace-nowrap text-text" data-testid="home-units">{units[0] ?? '0'}{units.length > 1 && <span className="block text-xs leading-4 font-semibold whitespace-normal text-muted">{units.slice(1).join(' · ')}</span>}</p></div>
    </section>
  )
}

/** home_warehouse_activity_feed.dart (maxRows 5; homeRecentActivityFeedProvider: bundled purchases + stock audit). */
function ActivityFeed({ bid, period, bundled, go }: { bid: string; period: HomePeriod; bundled: Record<string, unknown>[] | null; go: (r: string) => void }) {
  const [sheet, setSheet] = useState<HomeActivityItem | null>(null)
  const q = useWarehouseActivity(bid, { full: false, bundled })
  const cap = 3
  const rows = q.data ?? []
  const visible = rows.slice(0, cap)
  return (
    <Card testId="home-activity">
      <div className="flex items-center justify-between gap-2">
        <div><p className="text-[15px] font-semibold text-text">{activityTitle(period)}</p></div>
        <button type="button" className="min-h-9 px-2 text-sm font-bold text-primary" onClick={() => go('/home/activity')}>View all</button>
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
