import { GPlus, GBell, GCatalog, GContacts, GPurchases, GReceipt, GReports, GScan, GSparkle, GStock, GTasks, GTruck } from '@/ui/Glyph'
/**
 * Port of home/presentation/home_page.dart (owner dashboard). Staff never reach /home (route guard sends them to /staff/home),
 * so the non-dashboard HomeQuickActionsGrid branch is not reachable here.
 * Data: GET /reports/home-overview?compact&shell_bundle (one call: summary, unit totals, stock_in_hand, home_operational),
 * GET /stock/opening/missing, GET /notifications?kind=reorder_request&unread_only.
 */
import { useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import {
  Cloud, CloudOff, Package, PencilLine, Receipt, RefreshCw, Settings, ShoppingCart, Truck, TriangleAlert, 
} from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { canSeeMoney, roleLabel } from '@/auth/permissions'
import { api, bizPath } from '@/api/client'
import { useBusinessId, useSession } from '@/auth/session'
import { localWipDraft } from '@/features/purchase/domain/purchaseDraft'
import type { HomeActivityItem } from './activityFeed'
import { useHomeOverviewRaw } from './useHomeOverview'
import { ActivityCompactRow, ActivityDetailSheet, PeriodFilterRow, activityTitle, useWarehouseActivity } from './activityUi'
import { useAlertSound } from '@/lib/useAlertSound'
import { Button, Sheet, Skeleton, useBreakpoint } from '@/ui'
import {
  homeInr, openingStockMissing, parseHomeOverview, periodLabel, pipelineBuckets,
  pipelinePending, refreshAgo, shortWarehouseName, unitsLine, unreadReorderRequests, useHomePeriod, warehouseCode,
  homeApiRange, type HomePeriod,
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
  const bp = useBreakpoint()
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
  const openingN = Number((opening.data as { missing_count?: unknown } | undefined)?.missing_count ?? 0) || 0
  let pending = pipelinePending(op?.deliveryPipeline)
  if (pending === 0) pending = dash?.pendingDeliveryCount ?? 0
  const lowCount = low + out
  const sh = dash?.stockInHand ?? null
  const inv = sh ? unitsLine(sh) : ''
  const failure = !!overview.error || !!dash?.degraded
  const syncKind: 'live' | 'saved' | 'offline' = !online ? 'offline' : failure ? 'saved' : 'live'
  const syncLabel = { live: 'Live', saved: 'Showing saved data', offline: 'Offline' }[syncKind]
  const title = shortWarehouseName(business?.branding_title || business?.name || 'Warehouse')
  const role = business ? roleLabel(business.role, superAdmin).toUpperCase() : 'OWNER'
  const bell = op?.notificationsUnread ?? 0
  useAlertSound(op ? bell : undefined)
  const wip = bid ? localWipDraft(bid) : null
  const retry = () => { void overview.refetch(); void opening.refetch(); void reorders.refetch() }

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-2.5" data-testid="home-page">
      {/* HomeCompactHeader */}
      <h1 className="sr-only">{title}</h1>

      {/* HomeLiveStatusBar */}
      <div className="flex items-center gap-2 px-1" data-testid="home-status-bar">
        <button type="button" className="flex min-h-10 min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setStatusOpen(true)}>
          {syncKind === 'offline' ? <CloudOff className="size-5 text-error" /> : <Cloud className={clsx('size-5', syncKind === 'live' ? 'text-success' : 'text-warning')} />}
          <span className="font-semibold text-text">{syncLabel}</span>
          <span className="truncate text-sm text-muted">{`· Updated ${refreshAgo(overview.dataUpdatedAt || null)}`}</span>
        </button>
        <span className="hidden shrink-0 text-xs font-semibold tracking-wide text-muted tablet:inline">{`${warehouseCode(bid)} · ${role}`}</span>
        {bp === 'phone' && (
          <button type="button" aria-label="Settings" onClick={() => void navigate('/settings')} className="grid size-10 place-items-center rounded-full text-body hover:bg-surface2"><Settings className="size-5" strokeWidth={1.75} /></button>
        )}

        {syncKind !== 'live' && <Button small variant="secondary" icon={<RefreshCw className="size-4" />} onClick={retry}>Retry</Button>}
      </div>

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

      {/* HomeStickyPeriodHeader / HomePeriodFilterRow */}
      <PeriodFilterRow />

      {!dash ? (
        overview.isError ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border-2 border-border bg-card p-6 text-center">
            <p className="font-bold text-text">Could not load live totals — check connection and retry.</p>
            <Button onClick={retry}>Retry</Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-busy="true" aria-label="Loading dashboard">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[100px] rounded-[18px]" />)}
          </div>
        )
      ) : (
        <>
          <QuickActions lowStock={lowCount} go={(r) => void navigate(r)} />

          <ControlCenter dash={dash} period={period} showMoney={showMoney} />

          {showMoney && period !== 'custom' && <SalesCard bid={bid} period={period} go={(r) => void navigate(r)} />}

          {/* alert chips */}
          {(low > 0 || pending > 0 || openingN > 0 || out > 0) && (
            <div className="flex flex-wrap gap-2" data-testid="home-alert-chips">
              {low > 0 && <AlertChip selected label={`Below reorder · ${low}`} onClick={() => void navigate('/stock/low-stock')} />}
              {pending > 0 && <AlertChip selected={low <= 0} label={`Pending delivery · ${pending}`} onClick={() => void navigate('/purchase?filter=pending_delivery')} />}
              {openingN > 0 && <AlertChip selected={low <= 0 && pending <= 0} label={`Opening stock · ${openingN}`} onClick={() => void navigate('/stock/opening-setup')} />}
              {out > 0 && <AlertChip selected={low <= 0 && pending <= 0 && openingN <= 0} label={`Out of stock · ${out}`} onClick={() => void navigate('/stock?status=out')} />}
            </div>
          )}

          {/* KPI grid */}
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" data-testid="home-kpis">
            <Kpi icon={<ShoppingCart className="size-5" />} tint="bg-info-bg text-info" secondary label="Purchases" value={String(dash.purchaseCount)} sub={periodLabel(period)} onClick={() => void navigate('/purchase')} />
            <Kpi icon={<Truck className="size-5" />} tint="bg-warning-bg text-warning" label="Pending delivery" value={String(pending)} sub={pending > 0 ? 'All dates, needs action' : 'All dates, clear'} accent={pending > 0} onClick={() => void navigate('/purchase?filter=pending_delivery')} />
            <Kpi icon={<TriangleAlert className="size-5" />} tint="bg-error-bg text-error" label="Need attention" value={String(lowCount)} sub={out > 0 ? `Below reorder ${low} · Out ${out}` : 'Below reorder + out of stock'} onClick={() => void navigate('/stock/low-stock')} />
            <Kpi icon={<Package className="size-5" />} tint="bg-success-bg text-success" secondary label="Warehouse" value={inv || String(sh?.itemCount ?? dash.itemSliceCount)} sub={inv ? `${sh!.itemCount} items on hand` : 'Active items'} onClick={() => void navigate('/stock')} />
          </div>

          <PipelineCard pipeline={op?.deliveryPipeline ?? null} showMoney={showMoney} go={(r) => void navigate(r)} />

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

function AlertChip({ label, selected, onClick }: { label: string; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className={clsx('rounded-full border-2 px-4 py-2 text-base font-extrabold', selected ? 'border-primary-edge bg-primary text-white' : 'border-border bg-card text-text')}>{label}</button>
  )
}

function Kpi({ label, value, sub, onClick, accent, secondary, icon, tint }: { label: string; value: string; sub: string; onClick: () => void; accent?: boolean; secondary?: boolean; icon?: ReactNode; tint?: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={`kpi-${label}`}
      className="flex min-h-[84px] flex-col rounded-xl border border-border bg-card p-2.5 text-left shadow-sm backdrop-blur-xl transition-transform active:scale-[0.98]">
      <span className="flex items-center gap-2">
        {icon && <span className={clsx('grid size-7 shrink-0 place-items-center rounded-full [&>svg]:size-4', tint)}>{icon}</span>}
        <span className="truncate text-[15px] font-semibold text-body">{label}</span>
      </span>
      <span className={clsx('flex flex-1 items-center', secondary ? 'text-[17px] font-bold' : 'text-[22px] font-extrabold', accent ? 'text-error' : secondary ? 'text-body' : 'text-text')} data-testid="kpi-value">{value}</span>
      <span className="line-clamp-2 text-base text-muted">{sub}</span>
    </button>
  )
}

function Card({ children, testId }: { children: ReactNode; testId?: string }) {
  return <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5 shadow-sm backdrop-blur-xl" data-testid={testId}>{children}</section>
}

/** home_delivery_pipeline_card.dart */
function PipelineCard({ pipeline, showMoney, go }: { pipeline: Record<string, unknown> | null; showMoney: boolean; go: (r: string) => void }) {
  if (!pipeline) return null
  const b = pipelineBuckets(pipeline)
  const rows: [string, string][] = []
  if (b.dispatched > 0) rows.push([`${b.dispatched} dispatched`, '/purchase?filter=delivery_dispatched'])
  if (b.arrived > 0) rows.push([`${b.arrived} at warehouse — verify now`, '/purchase?filter=delivery_arrived'])
  if (b.readyCommit > 0) rows.push([`${b.readyCommit} verified — commit to stock`, '/purchase?filter=delivery_commit'])
  if (b.stale > 0) rows.push([`${b.stale} stale, over 30 days — cancel or close`, '/purchase?filter=delivery_stale'])
  if (!rows.length && !(showMoney && b.pendingAmount >= 0.01)) return null
  return (
    <Card testId="home-pipeline">
      <button type="button" className="flex min-h-11 items-center gap-2 text-left" onClick={() => go('/purchase?filter=pending_delivery')}>
        <Truck className="size-5 text-warning" /><span className="text-lg font-extrabold text-text">Delivery pipeline</span>
      </button>
      <p className="text-sm text-muted">Not yet in system stock until staff verify and commit</p>
      {rows.map(([t, r]) => (
        <button key={r} type="button" onClick={() => go(r)} className="flex min-h-11 items-center rounded-md bg-surface2 px-3 text-left font-bold text-text">{t}</button>
      ))}
      {showMoney && b.pendingAmount >= 0.01 && <p className="font-bold text-text">{`Pending value · ${homeInr(b.pendingAmount)}`}</p>}
    </Card>
  )
}

/** home_purchase_control_center.dart */
function ControlCenter({ dash, period, showMoney }: { dash: ReturnType<typeof parseHomeOverview>; period: HomePeriod; showMoney: boolean }) {
  const units: string[] = []
  const q = (n: number) => (Math.abs(n) < 0.001 ? '' : Number.isInteger(n) ? String(n) : n.toFixed(1))
  if (dash.totalBags > 0.001) units.push(`${q(dash.totalBags)} bags`)
  if (dash.totalKg > 0.001) units.push(`${q(dash.totalKg)} KG`)
  if (dash.totalBoxes > 0.001) units.push(`${q(dash.totalBoxes)} boxes`)
  if (dash.totalTins > 0.001) units.push(`${q(dash.totalTins)} tins`)
  return (
    <section data-testid="home-control-center" className="flex flex-col gap-1.5 rounded-2xl bg-primary p-4 text-white shadow-sm">
      <p className="text-sm font-semibold text-white/80">{`Purchases (${periodLabel(period)})`}</p>
      {showMoney && <p className="text-[28px] leading-tight font-bold tracking-tight" data-testid="home-total-purchase">{homeInr(dash.totalPurchase)}</p>}
      {units.length > 0 && <p className="font-semibold text-white/90" data-testid="home-units">{units.join(' · ')}</p>}
      <p className="text-sm text-white/80">{`${dash.purchaseCount} ${dash.purchaseCount === 1 ? 'bill' : 'bills'} total${dash.supplierCount > 0 ? ` · ${dash.supplierCount} ${dash.supplierCount === 1 ? 'supplier' : 'suppliers'}` : ''}${dash.brokerCount > 0 ? ` · ${dash.brokerCount} ${dash.brokerCount === 1 ? 'broker' : 'brokers'}` : ''}`}</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {dash.receivedDeliveryCount > 0 && <span className="rounded-full bg-white/20 px-3 py-1 text-sm font-semibold">{`${dash.receivedDeliveryCount} received`}</span>}
        {dash.pendingDeliveryCount > 0 && <span className="rounded-full bg-[#fff1cc] px-3 py-1 text-sm font-semibold text-[#8f5f08]">{`${dash.pendingDeliveryCount} pending delivery`}</span>}
      </div>
      {showMoney && Math.abs(dash.totalProfit) > 0.01 && (
        <p className="text-sm text-white/85">Estimated Profit <b className="text-white">{`${homeInr(dash.totalProfit)}${dash.profitPercent != null ? ` (${dash.profitPercent.toFixed(1)}%)` : ''}`}</b></p>
      )}
    </section>
  )
}

/** New in React (no Dart widget): sales for the selected period, from GET /sales/summary (owner, admin, manager). */
function SalesCard({ bid, period, go }: { bid: string; period: HomePeriod; go: (r: string) => void }) {
  const range = homeApiRange(period, null)
  const q = useQuery({
    queryKey: ['home', bid, 'sales', range.from, range.to],
    enabled: !!bid,
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) => api<{ bills: number; total: number; due: number }>(bizPath(bid, '/sales/summary'), { query: { date_from: range.from, date_to: range.to }, signal }),
  })
  if (!q.data) return null // not allowed (staff) or not loaded: show nothing rather than an error
  const s = q.data
  return (
    <button type="button" data-testid="home-sales" onClick={() => go('/sales')} className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-left">
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary-soft text-primary"><Receipt className="size-6" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-muted">{`Sales (${periodLabel(period)})`}</span>
        <span className="block truncate text-xl font-extrabold text-text">{homeInr(s.total)}</span>
      </span>
      <span className="shrink-0 text-right text-sm text-muted">{`${s.bills} bill${s.bills === 1 ? '' : 's'}`}<br />{s.due > 0 ? <b className="text-warning">{`${homeInr(s.due)} to collect`}</b> : 'All paid'}</span>
    </button>
  )
}

/** home_owner_quick_actions.dart */
function QuickActions({ lowStock, go }: { lowStock: number; go: (r: string) => void }) {
  const actions: [string, ReactNode, string, number?][] = [
    ['Purchase', <GPurchases key="p" />, '/purchase/new'],
    ['Stock', <GStock key="s" />, '/stock'],
    ['Low stock', <GBell key="l" />, '/stock/low-stock', lowStock],
    ['Deliveries', <GTruck key="d" />, '/purchase?filter=delivery_commit'],
    ['Reports', <GReports key="r" />, '/reports'],
    ['Users', <GContacts key="u" />, '/settings/users'],
    ['Scan', <GScan key="q" />, '/barcode/scan'],
    ['Reorder', <GCatalog key="o" />, '/stock/reorder'],
    ['Daily log', <GTasks key="h" />, '/home/activity'],
    ['Sales', <GReceipt key="sa" />, '/sales'],
    ['Assistant', <GSparkle key="ai" />, '/assistant'],
  ]
  return (
    <section data-testid="home-tools" aria-label="Tools">
      <div className="chip-row !gap-3.5 pb-1">
        {actions.map(([label, icon, route, badge]) => (
          <button key={label} type="button" onClick={() => go(route)} className="relative flex w-[72px] flex-col items-center justify-start gap-1.5 p-0.5 text-text">
            <span className={clsx('relative', label === 'Purchase' ? '' : '')}><span className={clsx(label === 'Low stock' && lowStock === 0 ? 'story-ring seen' : 'story-ring')}><span className="grid size-[60px] place-items-center rounded-full border-[3px] border-card bg-surface2 text-text [&>svg]:size-7">{icon}</span></span>{label === 'Purchase' && <span className="absolute -right-0.5 -bottom-0.5 grid size-5 place-items-center rounded-full border-2 border-card bg-primary text-white"><GPlus className="size-3" strokeWidth={3} /></span>}</span><span className="w-full truncate text-center text-xs text-text">{label}</span>
            {badge ? <span className="absolute top-0 right-1 rounded-full bg-error px-1.5 text-xs font-bold text-white">{badge > 99 ? '99+' : badge}</span> : null}
          </button>
        ))}
      </div>
    </section>
  )
}

/** home_warehouse_activity_feed.dart (maxRows 3; homeRecentActivityFeedProvider: bundled purchases + stock audit). */
function ActivityFeed({ bid, period, bundled, go }: { bid: string; period: HomePeriod; bundled: Record<string, unknown>[] | null; go: (r: string) => void }) {
  const [expanded, setExpanded] = useState(false)
  const [sheet, setSheet] = useState<HomeActivityItem | null>(null)
  const q = useWarehouseActivity(bid, { full: false, bundled })
  const cap = 3
  const rows = q.data ?? []
  const visible = expanded ? rows : rows.slice(0, cap)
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
      {!expanded && rows.length > cap && <button type="button" className="min-h-11 self-start font-bold text-primary" onClick={() => setExpanded(true)}>{`Show ${rows.length - cap} more`}</button>}
      <ActivityDetailSheet item={sheet} onClose={() => setSheet(null)} />
    </Card>
  )
}
