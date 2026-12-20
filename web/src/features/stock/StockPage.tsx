/**
 * Port of features/stock/presentation/stock_page.dart (/stock, /staff/stock) with StockOperationalTopBar,
 * StockStatusQuickChips, StockInlineSearchBar, StockDeliveryFilterChips, StockWarehouseTableHeader,
 * StockWarehouseRow, StockPaginationBar (scrollOnly) and StockChangesTab.
 */
import { QuickPurchaseHost } from '@/features/stock/QuickPurchase'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { ArrowDown, ArrowLeft, ArrowUp, CalendarRange, Filter, Layers, MoreVertical, Package, RefreshCw, Search, SearchX, ShoppingCart, TriangleAlert, Truck, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { create } from 'zustand'
import { ApiError } from '@/api/client'
import { useBusinessId, useIsStaff, useSession } from '@/auth/session'
import { purchaseLink } from '@/features/purchase/links'
import type { HomePeriod } from '@/features/home/homeData'
import { downloadBlob } from '@/features/purchase/pdf/purchasePdf'
import { Button, SkeletonList, toast, useBreakpoint } from '@/ui'
import { buildStockChangesFeed, feedRowView, physicalCountsRecent, stockAuditRecent, type FeedFilter } from './stockChanges'
import {
  activeFilterSummary, countActiveFilters, deliveryCue, deliveryIndicator, diffCellLabel, diffQty, diffTone, EMPTY_OP, fetchStockShellBundle,
  hasScopedFilters, initialStockQuery, isNeverCounted, listStock, mergeStockPage, needsScopedTotals, PERIOD_BADGE, physicalCellLabel, prepareStockItems,
  rowAccent, rowMetaLine, rowPendingLine, scopedCounts, scopedFetchStatus, statusCountsFromSummary, statusTone, stockCsv, stockListMaxPage,
  stockPeriodStrings, systemCellLabel, type DeliveryFilter, type Obj, type StatusCounts, type StockListQuery, type StockOperationalFilters, type StockStatus,
  planCell,
} from './stockList'
import { StockDetailPane, StockFilterSheet, StockPeriodSheet, StockRowActionsSheet, TONE_TEXT } from './StockPanels'
import { buildStockListPdf } from './stockPdf'
import { OpeningStockSheet, StockUpdateSheet } from './StockUpdateSheet'
import { getStockItem, useStockUpdateUi } from './stockUpdate'

/** stockPagePeriodProvider (default allTime) — survives navigation like the Riverpod StateProvider. */
const useStockPeriod = create<{ period: HomePeriod; set: (p: HomePeriod) => void }>((set) => ({ period: 'allTime', set: (period) => set({ period }) }))
/** stockActivityFeedFilterProvider. */
const useFeedFilter = create<{ filter: FeedFilter; set: (f: FeedFilter) => void }>((set) => ({ filter: 'all', set: (filter) => set({ filter }) }))

const queryKeyOf = (q: StockListQuery, op: StockOperationalFilters) => JSON.stringify([q.perPage, q.q, q.category, q.subcategory, q.status, q.sort, q.includePeriod, q.periodStart, q.periodEnd, q.purchasedInPeriod, op.missingBarcodeOnly, op.missingItemCodeOnly, op.reorderOnly, op.unit, op.purchasedInPeriodOnly])
const TAB_ONE = new Set(['changes', 'movement', 'today', 'activity'])

export default function StockPage({ staffMode }: { staffMode?: boolean }) {
  const bid = useBusinessId()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const sessionStaff = useIsStaff()
  const isStaff = staffMode ?? sessionStaff
  const business = useSession((s) => s.business)
  const bp = useBreakpoint()
  const desktop = bp === 'desktop'
  const period = useStockPeriod((s) => s.period)
  const setPeriod = useStockPeriod((s) => s.set)

  const tab = TAB_ONE.has(params.get('tab') ?? '') ? 1 : 0
  const setTab = (t: 0 | 1) => setParams((p) => { const n = new URLSearchParams(p); if (t === 1) n.set('tab', 'changes'); else n.delete('tab'); return n }, { replace: true })

  const [query, setQuery] = useState<StockListQuery>(() => initialStockQuery(useStockPeriod.getState().period, params.get('status')))
  const [op, setOp] = useState<StockOperationalFilters>(EMPTY_OP)
  const [delivery, setDelivery] = useState<DeliveryFilter>('all')
  const [searchOpen, setSearchOpen] = useState(false)
  const [text, setText] = useState('')
  const [sheet, setSheet] = useState<'period' | 'filters' | 'more' | null>(null)
  const [actionItem, setActionItem] = useState<Obj | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const updateReq = useStockUpdateUi((st) => st.req)
  const closeUpdate = useStockUpdateUi((st) => st.close)
  const opening = useStockUpdateUi((st) => st.opening)
  const openOpening = useStockUpdateUi((st) => st.openOpening)

  // StockInlineSearchBar → 180ms debounce into q.
  useEffect(() => {
    const t = setTimeout(() => setQuery((q) => (q.q === text.trim() ? q : { ...q, q: text.trim(), page: 1 })), 180)
    return () => clearTimeout(t)
  }, [text])
  // route ?status= sync (GoRouter re-entry).
  const routeStatus = params.get('status')
  useEffect(() => { if (routeStatus != null) setQuery((q) => ({ ...q, status: initialStockQuery('allTime', routeStatus).status, page: 1 })) }, [routeStatus])

  const key = queryKeyOf(query, op)
  const list = useInfiniteQuery({
    queryKey: ['stock', bid, 'list', key],
    initialPageParam: 1,
    queryFn: async ({ pageParam, signal }) => {
      if (pageParam === 1) {
        const b = await fetchStockShellBundle(bid, query, op, signal)
        return { items: b.list.items ?? [], total: b.list.total ?? 0, page: 1, bundle: b }
      }
      const r = await listStock(bid, query, op, pageParam, signal)
      return { items: r.items ?? [], total: r.total ?? 0, page: pageParam, bundle: null }
    },
    getNextPageParam: (last) => (last.page < stockListMaxPage(last.total, query.perPage) ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
    staleTime: 25_000,
    enabled: !!bid,
  })
  const first = list.data?.pages[0]
  const bundle = first?.bundle ?? null
  const total = first?.total ?? 0
  const rawItems = useMemo(() => (list.data?.pages ?? []).reduce<Obj[]>((acc, p) => mergeStockPage(acc, p.items), []), [list.data])
  const items = useMemo(() => prepareStockItems(rawItems, query, op, delivery, text), [rawItems, query, op, delivery, text])

  // StockStatusQuickChips counts: bundle summary (unscoped) or one scoped listStock GET.
  const scoped = needsScopedTotals(query, op)
  const fetchStatus = scopedFetchStatus(query.status)
  const scopedTotal = useQuery({
    queryKey: ['stock', bid, 'scoped-total', key, fetchStatus],
    queryFn: ({ signal }) => listStock(bid, { ...query, perPage: 1, status: fetchStatus }, op, 1, signal),
    enabled: !!bid && scoped,
    staleTime: 25_000,
  })
  const summaryTotal = Number(bundle?.status_counts?.total_items ?? 0)
  const allFallback = useQuery({
    queryKey: ['stock', bid, 'all-total'],
    queryFn: ({ signal }) => listStock(bid, { ...query, perPage: 1, status: 'all', sort: 'recent', q: '', subcategory: '', category: '' }, EMPTY_OP, 1, signal),
    enabled: !!bid && !scoped && !!bundle && summaryTotal <= 0,
  })
  const counts: Partial<StatusCounts> | null = scoped
    ? scopedTotal.data ? scopedCounts(fetchStatus, scopedTotal.data.total) : null
    : bundle ? statusCountsFromSummary(bundle.status_counts, summaryTotal > 0 ? summaryTotal : allFallback.data?.total) : null
  const deliveryCounts = { pending: Number(bundle?.delivery_counts?.pending ?? 0), delivered: Number(bundle?.delivery_counts?.delivered ?? 0) }

  // infinite scroll (past ~80%): sentinel near the end.
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver((es) => { if (es[0]?.isIntersecting && list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage() }, { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [list, items.length])

  const selected = desktop ? (items.find((r) => String(r.id) === selectedId) ?? items[0] ?? null) : null
  const filterCount = countActiveFilters(query, op)
  const setStatus = (s: StockStatus) => setQuery((q) => ({ ...q, status: s, page: 1 }))
  const clearFilters = () => {
    setQuery((q) => ({ ...q, status: 'all', subcategory: '', supplier: '', q: '', page: 1 }))
    setOp(EMPTY_OP); setDelivery('all'); setText('')
  }
  const pickPeriod = (p: HomePeriod) => {
    setSheet(null); setPeriod(p)
    setQuery((q) => ({ ...q, includePeriod: true, ...stockPeriodStrings(p), page: 1 }))
  }
  const onRowTap = (it: Obj) => {
    if (desktop) setSelectedId(String(it.id))
    else setActionItem(it)
  }

  const exportPdf = () => {
    if (!items.length) { toast.info('No stock rows to export.'); return }
    const summary = activeFilterSummary(query, op)
    try {
      toast.info('Preparing stock PDF…')
      const blob = buildStockListPdf(business?.branding_title?.trim() || business?.name || 'Business', items.slice(0, 500), summary || null)
      downloadBlob(blob, 'harisree_stock_statement.pdf')
      toast.success('PDF download started')
    } catch {
      toast.error('Could not create stock PDF. Try fewer filters.')
    }
  }
  const exportExcel = () => {
    if (!items.length) return
    downloadBlob(new Blob([stockCsv(items)], { type: 'text/csv' }), 'harisree_stock_export.csv')
  }
  const authLost = list.error instanceof ApiError && (list.error.status === 401 || list.error.status === 403)

  const listBody = list.isLoading ? <SkeletonList rows={12} />
    : list.isError && !first ? (
      <div role="alert" className="flex flex-col items-center gap-2 py-12 text-center" data-testid="stock-load-error">
        <p className="text-lg font-bold text-text">{authLost ? 'Sign in to load stock' : 'Unable to load stock'}</p>
        <p className="text-body">Check your connection, then retry.</p>
        <Button variant="secondary" onClick={() => void list.refetch()}>Retry</Button>
      </div>
    ) : (
      <>
        {items.length === 0 ? (
          (counts?.all ?? 0) > 0 && list.isError ? (
            <Empty title="Stock list did not load" sub={`Counts show ${counts?.all ?? 0} items but the list request failed. Tap Refresh or sign in again.`} action="Retry load" onAction={() => void list.refetch()} />
          ) : rawItems.length > 0 || filterCount > 0 || query.q || query.supplier || delivery !== 'all' || query.status !== 'all' ? (
            <Empty title="No items match filters" sub="Open Filters and tap Clear advanced, or change the status chips above." action="Clear filters" onAction={clearFilters} />
          ) : (
            <Empty title="No stock items yet" sub="Add catalog items to start tracking warehouse stock." action="Refresh" onAction={() => void list.refetch()} />
          )
        ) : (
          <div className="flex flex-col" data-testid="stock-table">
            <TableHeader wide={desktop} />
            {items.map((it, i) => (
              <StockRow key={String(it.id)} item={it} wide={desktop} first={i === 0} selected={desktop && String(selected?.id) === String(it.id)} onTap={() => onRowTap(it)} onOrder={isStaff ? undefined : (id, qty) => void navigate(purchaseLink([id], { qty }))} />
            ))}
          </div>
        )}
        {items.length > 0 && rawItems.length < total && (
          <div className="flex items-center justify-center gap-3 py-3 text-sm font-semibold text-body" data-testid="stock-pager">
            <span>{`Showing ${rawItems.length} of ${total}`}</span><span className="text-muted">Scroll for more</span>
          </div>
        )}
        <div ref={sentinel} aria-hidden className="h-px" />
      </>
    )

  const listTab = (
    <div className="flex flex-col gap-2">
      <StatusChips selected={query.status} counts={counts} filtersActive={filterCount > 0 || hasScopedFilters(query, op)} error={scoped ? scopedTotal.isError : list.isError && !bundle} onRetry={() => void (scoped ? scopedTotal.refetch() : list.refetch())} onSelect={setStatus} />
      {searchOpen && (
        <label className="flex h-12 items-center gap-2 rounded-lg border-2 border-border bg-card px-3">
          <Search className="size-5 text-muted" />
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Search item, code, barcode…" aria-label="Search stock" className="min-w-0 flex-1 bg-transparent text-base text-text outline-none" />
          <button type="button" aria-label="Clear" onClick={() => setText('')}><X className="size-5 text-muted" /></button>
        </label>
      )}
      {(deliveryCounts.pending > 0 || deliveryCounts.delivered > 0) && (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] tablet:mx-0 tablet:flex-wrap tablet:overflow-visible tablet:px-0" data-testid="stock-delivery-chips">
          <CountChip label="All" selected={delivery === 'all'} onClick={() => setDelivery('all')} />
          <CountChip label="Pending truck" count={deliveryCounts.pending} icon={<Truck className="size-4" />} selected={delivery === 'pending'} onClick={() => setDelivery('pending')} />
          <CountChip label="Delivered" count={deliveryCounts.delivered} icon={<Truck className="size-4" />} selected={delivery === 'delivered'} onClick={() => setDelivery('delivered')} />
        </div>
      )}
      {list.isFetching && !list.isLoading && !list.isFetchingNextPage && <div className="h-0.5 animate-pulse bg-primary" aria-hidden />}
      {listBody}
    </div>
  )

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-3" data-testid="stock-page">
      <header className="flex items-center gap-1">
        <button type="button" aria-label="Home" title="Home" onClick={() => void navigate(isStaff ? '/staff/home' : '/home')} className="hidden size-11 place-items-center rounded-full hover:bg-surface2 tablet:grid"><ArrowLeft className="size-6" /></button>
        <h1 className="sr-only">{tab === 1 ? 'Stock activity' : 'Stock'}</h1>
        <div role="tablist" className="flex flex-1 gap-1 tablet:flex-none">
          {(['Stock', 'Activity'] as const).map((l, i) => (
            <button key={l} role="tab" type="button" aria-selected={tab === i} onClick={() => setTab(i as 0 | 1)}
              className={clsx('min-h-10 rounded-full px-4 text-[14px] font-semibold', tab === i ? 'bg-primary-soft text-primary' : 'text-body')}>{l}</button>
          ))}
        </div>
        <div className="hidden flex-1 tablet:block" />
        <IconBtn label="Filter by period" badge={period !== 'allTime' ? PERIOD_BADGE[period] : null} onClick={() => setSheet('period')}><CalendarRange className="size-5" strokeWidth={1.75} /></IconBtn>
        {tab === 0 && <IconBtn label="Filters" badge={filterCount > 0 ? String(filterCount) : null} onClick={() => setSheet('filters')}><Filter className="size-5" strokeWidth={1.75} /></IconBtn>}
        {tab === 0 && <IconBtn label={searchOpen ? 'Hide search' : 'Search'} onClick={() => setSearchOpen((v) => !v)}>{searchOpen ? <SearchX className="size-5" strokeWidth={1.75} /> : <Search className="size-5" strokeWidth={1.75} />}</IconBtn>}
        <div className="relative">
          <IconBtn label="More" onClick={() => setSheet(sheet === 'more' ? null : 'more')}><MoreVertical className="size-5" strokeWidth={1.75} /></IconBtn>
          {sheet === 'more' && (
            <div role="menu" className="absolute top-full right-0 z-20 mt-1 flex min-w-56 flex-col rounded-lg border border-border bg-card p-1 shadow-lg">
              {([
                ...(!isStaff ? [['Download stock PDF', exportPdf], ['Download stock Excel', exportExcel]] : []),
                ['Scan', () => void navigate('/barcode/scan?return=stock')],
                ...(!isStaff ? [['Stock movement', () => setTab(1)], ['Add item', () => void navigate('/catalog/quick-add')]] : []),
              ] as [string, () => void][]).map(([label, fn]) => (
                <button key={label} role="menuitem" type="button" onClick={() => { setSheet(null); fn() }} className="min-h-11 rounded-md px-3 text-left font-semibold text-text hover:bg-surface2">{label}</button>
              ))}
            </div>
          )}
        </div>
      </header>
      {tab === 0 ? (
        desktop ? (
          <div className="grid grid-cols-[5fr_4fr] items-start gap-4">
            {listTab}
            <div className="sticky top-4"><StockDetailPane bid={bid} item={selected} isStaff={isStaff} /></div>
          </div>
        ) : listTab
      ) : (
        <StockChangesTab bid={bid} period={period} isStaff={isStaff} />
      )}
      <StockPeriodSheet open={sheet === 'period'} current={period} onPick={pickPeriod} onClose={() => setSheet(null)} />
      <StockFilterSheet open={sheet === 'filters'} bid={bid} isStaff={isStaff} query={query} op={op}
        onApply={(q, o, close) => { setQuery((cur) => ({ ...cur, ...q })); setOp(o); setSelectedId(null); if (close) setSheet(null) }} onClose={() => setSheet(null)} />
      <StockUpdateSheet req={updateReq} onClose={closeUpdate} />
      <QuickPurchaseHost />
      <OpeningStockSheet item={opening} onClose={() => openOpening(null)} />
      <StockRowActionsSheet item={actionItem} onClose={() => setActionItem(null)} isStaff={isStaff} />
    </div>
  )
}

function IconBtn({ label, badge, onClick, children }: { label: string; badge?: string | null; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="relative grid size-10 place-items-center rounded-full text-text hover:bg-surface2 tablet:size-9">
      {children}
      {badge && <span className="absolute -top-0.5 -right-0.5 rounded-full bg-primary px-1.5 text-xs font-bold text-white">{badge}</span>}
    </button>
  )
}

function CountChip({ label, count, icon, selected, onClick }: { label: string; count?: number | null; icon?: React.ReactNode; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick}
      className={clsx('inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border-2 px-3.5 font-semibold whitespace-nowrap', selected ? 'border-primary bg-primary-soft text-primary' : 'border-border bg-card text-body')}>
      {icon}{label}{count !== undefined && <b className="text-text">{count == null ? '—' : count}</b>}
    </button>
  )
}

/** StockStatusQuickChips. Non-selected counts hide (—) while filters are active. */
function StatusChips({ selected, counts, filtersActive, error, onRetry, onSelect }: {
  selected: StockStatus; counts: Partial<StatusCounts> | null; filtersActive: boolean; error: boolean; onRetry: () => void; onSelect: (s: StockStatus) => void
}) {
  if (error && !counts) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-3">
        <span className="flex-1"><b className="block text-text">Could not load stock counts</b><span className="text-body">Check your connection, then retry.</span></span>
        <Button small variant="secondary" onClick={onRetry}>Retry</Button>
      </div>
    )
  }
  const lowSel = selected === 'low' || selected === 'shortage'
  const c = (v: number | undefined, sel: boolean) => (!counts || (filtersActive && !sel) ? null : (v ?? 0))
  return (
    <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] tablet:mx-0 tablet:flex-wrap tablet:overflow-visible tablet:px-0" data-testid="stock-status-chips">
      <CountChip label="All" icon={<Layers className="size-4" />} count={c(counts?.all, selected === 'all')} selected={selected === 'all'} onClick={() => onSelect('all')} />
      <CountChip label="Low" icon={<TriangleAlert className="size-4" />} count={c((counts?.low ?? 0) + (counts?.critical ?? 0), lowSel)} selected={lowSel} onClick={() => onSelect('shortage')} />
      <CountChip label="Out" icon={<ShoppingCart className="size-4" />} count={c(counts?.out, selected === 'out')} selected={selected === 'out'} onClick={() => onSelect('out')} />
      {((counts?.not_counted ?? 0) > 0 || selected === 'not_counted') && (
        <CountChip label="Not counted" icon={<Package className="size-4" />} count={c(counts?.not_counted, selected === 'not_counted')} selected={selected === 'not_counted'} onClick={() => onSelect('not_counted')} />
      )}
    </div>
  )
}

function Empty({ title, sub, action, onAction }: { title: string; sub: string; action: string; onAction: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 py-12 text-center" data-testid="stock-empty">
      <img src="/scenes/empty-inventory.svg" alt="" className="mb-1 h-28 w-auto" />
      <p className="text-lg font-bold text-text">{title}</p>
      <p className="max-w-md text-body">{sub}</p>
      <Button variant="secondary" onClick={onAction}>{action}</Button>
    </div>
  )
}

const METRIC_W = 'w-20 lg:w-24'
/** StockWarehouseTableHeader. */
function TableHeader({ wide }: { wide: boolean }) {
  const h = 'text-[11px] font-semibold tracking-wide text-muted uppercase'
  return (
    <div className="flex items-stretch rounded-t-2xl border border-border bg-white/60 backdrop-blur-xl">
      <div className={clsx('flex-1 px-2 py-2', h)}>ITEM</div>
      <div className={clsx(METRIC_W, 'px-1 py-2 text-center', h)} title="System — ledger on-hand">In system</div>
      <div className={clsx(METRIC_W, 'px-1 py-2 text-center', h)} title="Purchase plan — truck coming, or what to order">Plan</div>
      {wide && <div className={clsx(METRIC_W, 'px-1 py-2 text-center', h)} title="Counted — last warehouse count">Counted</div>}
      {wide && <div className={clsx(METRIC_W, 'px-1 py-2 text-center', h)} title="Physical minus system">Difference</div>}
    </div>
  )
}

/** StockWarehouseRow. */
function StockRow({ item, wide, first, selected, onTap, onOrder }: { item: Obj; wide: boolean; first: boolean; selected: boolean; onTap: () => void; onOrder?: (id: string, qty: number) => void }) {
  const accent = rowAccent(item)
  const cue = deliveryCue(item)
  const kind = deliveryIndicator(item)
  const meta = rowMetaLine(item)
  const pendingLine = rowPendingLine(item)
  const d = diffQty(item)
  return (
    <div data-testid="stock-row" onClick={onTap} aria-current={selected || undefined}
      className={clsx('relative flex w-full cursor-pointer items-stretch border-b border-border/70 text-left transition-colors', first && 'border-t-0', selected ? 'bg-primary-soft' : 'bg-card hover:bg-white active:bg-primary-soft',
        wide ? 'min-h-14' : 'min-h-[68px]')}>
      <button type="button" aria-label={`Open ${String(item.name ?? 'item')}`} className="pointer-events-none absolute inset-0 focus-visible:ring-2 focus-visible:ring-primary" />
      <span aria-hidden className={clsx('relative my-auto ml-3 grid size-11 shrink-0 place-items-center rounded-xl text-base font-bold', accent === 'error' ? 'bg-error-bg text-error' : accent === 'warning' ? 'bg-warning-bg text-warning' : 'bg-primary-soft text-primary')}>
        {String(item.name ?? '?').trim().charAt(0).toUpperCase()}
        <i className={clsx('absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-card', accent === 'error' ? 'bg-error' : accent === 'warning' ? 'bg-warning' : 'bg-primary')} />
      </span>
      <div className="min-w-0 flex-1 px-3 py-2">
        <p className="line-clamp-2 break-words font-semibold leading-snug text-text" data-testid="stock-row-name">{String(item.name ?? '—')}</p>
        {!wide && <p className="truncate text-sm text-muted">{isNeverCounted(item) ? 'Not counted' : `Counted ${physicalCellLabel(item)} · Diff ${diffCellLabel(item)}`}</p>}
        {pendingLine && <p className="text-sm font-extrabold text-[#7c3aed]">{pendingLine}</p>}
        {(cue || meta) && (
          <p className="flex items-center gap-1.5 text-sm text-body">
            {cue && (
              <span className={clsx('inline-flex items-center gap-1 rounded border px-1 font-black', kind === 'delivered' ? 'border-success/40 bg-success-bg text-success' : 'border-[#b45309]/45 bg-[#b45309]/10 text-[#b45309]')} data-testid="stock-delivery-cue">
                <Truck className="size-3" />{cue.primary !== '•' && cue.primary}{cue.secondary && ` · ${cue.secondary}`}
              </span>
            )}
            {meta && <span className="truncate">{meta}</span>}
          </p>
        )}
      </div>
      <Metric primary={systemCellLabel(item)} cls={TONE_TEXT[statusTone(item)]} testid="stock-cell-system" pill />
      <PlanMetric item={item} onOrder={onOrder} />
      {wide && (isNeverCounted(item) ? <Metric primary="Not" sub="counted" cls="text-body" testid="stock-cell-counted" /> : <Metric primary={physicalCellLabel(item)} cls={TONE_TEXT.teal} testid="stock-cell-counted" />)}
      {wide && <Metric primary={diffCellLabel(item)} cls={TONE_TEXT[diffTone(d)]} testid="stock-cell-diff" />}
    </div>
  )
}
/** Purchase plan cell: truck coming (purple) or order hint (amber, tap to open a prefilled purchase; owner only). */
function PlanMetric({ item, onOrder }: { item: Obj; onOrder?: (id: string, qty: number) => void }) {
  const p = planCell(item)
  const tone = p.kind === 'pending' ? 'text-[#7c3aed]' : p.kind === 'order' ? 'text-warning' : 'text-muted'
  if (p.kind === 'order' && onOrder) {
    return (
      <span className={clsx(METRIC_W, 'flex shrink-0 items-center justify-center px-0.5')} data-testid="stock-cell-plan">
        <button type="button" aria-label={`Order ${String(item.name ?? 'item')}`} data-testid="stock-plan-order"
          onClick={(e) => { e.stopPropagation(); onOrder(String(item.id), p.qty) }}
          className={clsx('pointer-events-auto relative z-10 flex min-h-11 w-full flex-col items-center justify-center rounded-lg bg-warning/10 px-1 text-center', tone)}>
          <span className="truncate text-lg font-black">{p.primary}</span>{p.sub && <span className="text-xs font-extrabold opacity-85">{p.sub}</span>}
        </button>
      </span>
    )
  }
  return <Metric primary={p.primary} sub={p.sub} cls={tone} testid="stock-cell-plan" />
}
function Metric({ primary, sub, cls, testid, pill }: { primary: string; sub?: string; cls: string; testid: string; pill?: boolean }) {
  if (pill) return (
    <span className={clsx(METRIC_W, 'flex shrink-0 items-center justify-center px-1')} data-testid={testid}>
      <span className={clsx('min-w-[52px] truncate rounded-full border border-border-strong bg-card px-3 py-1.5 text-center text-[17px] font-bold', cls)}>{primary}</span>
    </span>
  )
  return (
    <span className={clsx(METRIC_W, 'flex shrink-0 flex-col items-center justify-center px-1 text-center', cls)} data-testid={testid}>
      <span className="truncate text-[17px] font-bold">{primary}</span>
      {sub && <span className="text-xs font-semibold opacity-85">{sub}</span>}
    </span>
  )
}

/** StockChangesTab. */
function StockChangesTab({ bid, period, isStaff }: { bid: string; period: HomePeriod; isStaff: boolean }) {
  const navigate = useNavigate()
  const filter = useFeedFilter((s) => s.filter)
  const setFilter = useFeedFilter((s) => s.set)
  const openUpdate = useStockUpdateUi((s) => s.open)
  const feed = useQuery({
    queryKey: ['stock', bid, 'changes-feed'],
    queryFn: async () => {
      const [audit, physical] = await Promise.all([stockAuditRecent(bid), physicalCountsRecent(bid).catch(() => [] as Obj[])])
      return { audit, physical }
    },
    staleTime: 120_000,
    enabled: !!bid,
  })
  const rows = useMemo(() => (feed.data ? buildStockChangesFeed(feed.data.audit, feed.data.physical, period, filter) : []), [feed.data, period, filter])
  const label = PERIOD_BADGE[period] === 'All' ? 'all time' : (PERIOD_BADGE[period] ?? '').toLowerCase()
  return (
    <div className="flex flex-col gap-2" data-testid="stock-changes-tab">
      <div className="flex flex-wrap gap-2">
        <CountChip label="All activity" selected={filter === 'all'} onClick={() => setFilter('all')} />
        <CountChip label="Today's physical" selected={filter === 'todayPhysical'} onClick={() => setFilter('todayPhysical')} />
      </div>
      {feed.isLoading ? <SkeletonList rows={8} />
        : feed.isError ? (
          <div role="alert" className="flex flex-col items-center gap-2 py-10 text-center">
            <p className="font-bold text-text">Could not load stock activity</p>
            <Button variant="secondary" icon={<RefreshCw className="size-4" />} onClick={() => void feed.refetch()}>Retry</Button>
          </div>
        ) : rows.length === 0 ? (
          <Empty title={filter === 'todayPhysical' ? 'No physical counts today' : 'No stock activity'}
            sub={filter === 'todayPhysical' ? 'Floor remaining edits will show here after staff save Physical.' : `Nothing logged for ${label}. Try a wider period.`}
            action="Refresh" onAction={() => void feed.refetch()} />
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-xl border-2 border-border bg-card">
            {rows.map((r, i) => {
              const v = feedRowView(r)
              const Icon = v.physical ? Package : v.up ? ArrowUp : ArrowDown
              return (
                <li key={String(r.id ?? i)}>
                  <button type="button" data-testid="stock-change-row" disabled={!v.itemId}
                    onClick={() => { if (!v.itemId) return; if (!isStaff) { void navigate(`/catalog/item/${v.itemId}?tab=activity`); return } void getStockItem(bid, v.itemId).then((it) => (Object.keys(it).length ? openUpdate({ item: it, allowSystem: false, skipInitialRefresh: true }) : navigate(`/catalog/item/${v.itemId}?tab=activity`))).catch(() => void navigate(`/catalog/item/${v.itemId}?tab=activity`)) }}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-surface2 disabled:cursor-default">
                    <span className={clsx('grid size-10 shrink-0 place-items-center rounded-full bg-surface2', TONE_TEXT[v.tone])}><Icon className="size-5" /></span>
                    <span className="min-w-0 flex-1"><b className="block truncate text-text">{v.name}</b><span className="block truncate text-sm text-body">{v.subtitle}</span></span>
                    <b className={clsx('text-lg', TONE_TEXT[v.tone])}>{v.trailing}</b>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
    </div>
  )
}
