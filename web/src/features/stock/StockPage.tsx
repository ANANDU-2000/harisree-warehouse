/**
 * Port of features/stock/presentation/stock_page.dart (/stock, /staff/stock) with StockOperationalTopBar,
 * StockStatusQuickChips, StockInlineSearchBar, StockDeliveryFilterChips, StockWarehouseTableHeader,
 * StockWarehouseRow, StockPaginationBar (scrollOnly) and StockChangesTab.
 */
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { ArrowDown, ArrowLeft, ArrowUp, Filter, Layers, MoreVertical, Package, Pencil, RefreshCw, ShoppingCart, TriangleAlert, Truck } from '@/ui/icons'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { create } from 'zustand'
import { ApiError } from '@/api/client'
import { useBusinessId, useIsStaff, useSession } from '@/auth/session'
import { purchaseLink } from '@/features/purchase/links'
import type { HomePeriod } from '@/features/home/homeData'
import { downloadBlob } from '@/features/purchase/pdf/purchasePdf'
import { Button, SearchField, SkeletonList, toast, useBreakpoint } from '@/ui'
import { buildStockChangesFeed, feedRowView, physicalCountsRecent, stockAuditRecent, type FeedFilter } from './stockChanges'
import {
  activeFilterSummary, countActiveFilters, countedLine, EMPTY_OP, fetchStockShellBundle,
  hasScopedFilters, inHandLabel, initialStockQuery, listStock, mergeStockPage, needsScopedTotals, PERIOD_BADGE, prepareStockItems,
  scopedCounts, scopedFetchStatus, statusCountsFromSummary, statusTone, stockCsv, stockListMaxPage,
  stockPeriodStrings, systemCellLabel, type DeliveryFilter, type Obj, type StatusCounts, type StockListQuery, type StockOperationalFilters, type StockStatus,
  formatStockQtyForUnit, neverStocked, planCell, rowUnit, shortRelative, statusLabel, stockDiff, TONE_TEXT,
} from './stockList'
import { StockDetailPane, StockFilterSheet, StockPeriodSheet } from './StockPanels'
import { buildStockListPdf } from './stockPdf'
import { useItemCard, type CardField } from './stockUpdate'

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

  const [query, setQuery] = useState<StockListQuery>(() => ({ ...initialStockQuery(useStockPeriod.getState().period, params.get('status')), q: params.get('q')?.trim() ?? '' }))
  const [op, setOp] = useState<StockOperationalFilters>(EMPTY_OP)
  const [delivery, setDelivery] = useState<DeliveryFilter>('all')
  const searchOpen = true
  const [text, setText] = useState(params.get('q') ?? '')
  const [sheet, setSheet] = useState<'period' | 'filters' | 'more' | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const openCard = useItemCard((st) => st.open)
  const [paneField, setPaneField] = useState<{ field?: CardField; n: number }>({ n: 0 })

  // StockInlineSearchBar → 180ms debounce into q.
  useEffect(() => {
    const t = setTimeout(() => setQuery((q) => (q.q === text.trim() ? q : { ...q, q: text.trim(), page: 1 })), 180)
    return () => clearTimeout(t)
  }, [text])
  // route ?status= sync (GoRouter re-entry).
  const routeStatus = params.get('status')
  useEffect(() => { if (routeStatus != null) setQuery((q) => ({ ...q, status: initialStockQuery('allTime', routeStatus).status, page: 1 })) }, [routeStatus])

  const routeSearch = params.get('q')
  useEffect(() => { if (routeSearch != null) setText(routeSearch) }, [routeSearch])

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
  const onRowTap = (it: Obj, field?: CardField) => {
    if (desktop) { setSelectedId(String(it.id)); setPaneField((p) => ({ field, n: field ? p.n + 1 : p.n })) }
    else openCard(it, field)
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
            <Empty title="No items match filters" sub="Clear the filters or pick another status above." action="Clear filters" onAction={clearFilters} />
          ) : (
            <Empty title="No stock items yet" sub="Add catalog items to start tracking warehouse stock." action="Refresh" onAction={() => void list.refetch()} />
          )
        ) : (
          <div className="-mx-4 flex flex-col tablet:mx-0" data-testid="stock-table">
            <TableHeader />
            {items.map((it, i) => (
              <StockRow key={String(it.id)} item={it} staff={isStaff} first={i === 0} selected={desktop && String(selected?.id) === String(it.id)} onTap={(f) => onRowTap(it, f)} onOrder={isStaff ? undefined : (id, qty) => void navigate(purchaseLink([id], { qty }))} />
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
      {searchOpen && (
        <div className="flex items-center gap-2">
          <SearchField label="Search stock" placeholder="Search items…" value={text} onChange={setText} />
        {tab === 0 && <IconBtn boxed label="Filters" badge={filterCount > 0 ? String(filterCount) : null} onClick={() => setSheet('filters')}><Filter className="size-5" strokeWidth={1.75} /></IconBtn>}
        <div className="relative">
          <IconBtn boxed label="More" onClick={() => setSheet(sheet === 'more' ? null : 'more')}><MoreVertical className="size-5" strokeWidth={1.75} /></IconBtn>
          {sheet === 'more' && (
            <div role="menu" className="absolute top-full right-0 z-20 mt-1 flex min-w-56 flex-col rounded-lg border border-border bg-card p-1 shadow-lg">
              {([
                ['Change period' + (period !== 'allTime' ? ` (${PERIOD_BADGE[period]})` : ''), () => setSheet('period')],
                ...(!isStaff ? [['Download stock PDF', exportPdf], ['Download stock Excel', exportExcel]] : []),
                ['Scan', () => void navigate('/barcode/scan?return=stock')],
                ...(!isStaff ? [['Stock movement', () => setTab(1)], ['Add item', () => void navigate('/catalog/quick-add')]] : []),
              ] as [string, () => void][]).map(([label, fn]) => (
                <button key={label} role="menuitem" type="button" onClick={() => { setSheet(null); fn() }} className="min-h-11 rounded-md px-3 text-left font-semibold text-text hover:bg-surface2">{label}</button>
              ))}
            </div>
          )}
        </div>
        </div>
      )}
      <StatusChips deliveryPending={deliveryCounts.pending} deliverySel={delivery === 'pending'} onDelivery={() => setDelivery(delivery === 'pending' ? 'all' : 'pending')} selected={query.status} counts={counts} filtersActive={filterCount > 0 || hasScopedFilters(query, op)} error={scoped ? scopedTotal.isError : list.isError && !bundle} onRetry={() => void (scoped ? scopedTotal.refetch() : list.refetch())} onSelect={setStatus} />
      {list.isFetching && !list.isLoading && !list.isFetchingNextPage && <div className="h-0.5 animate-pulse bg-primary" aria-hidden />}
      {listBody}
    </div>
  )

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-3 pb-20 tablet:pb-0" data-testid="stock-page">
      <header data-keep-back className={clsx('flex items-center gap-1', tab === 0 && 'hidden')}>
        {tab === 1 && <button type="button" aria-label="Back to stock" onClick={() => setTab(0)} className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-xl px-2 text-[15px] font-semibold text-primary hover:bg-primary-soft"><ArrowLeft className="size-5" />All stock</button>}
        <h1 className="sr-only">{tab === 1 ? 'Stock activity' : 'Stock'}</h1>
      </header>
      {tab === 0 ? (
        desktop ? (
          <div className="grid grid-cols-[3fr_2fr] items-start gap-4">
            {listTab}
            <div className="sticky top-4"><StockDetailPane bid={bid} item={selected} focus={paneField} /></div>
          </div>
        ) : listTab
      ) : (
        <StockChangesTab bid={bid} period={period} />
      )}
      <StockPeriodSheet open={sheet === 'period'} current={period} onPick={pickPeriod} onClose={() => setSheet(null)} />
      <StockFilterSheet open={sheet === 'filters'} bid={bid} isStaff={isStaff} query={query} op={op}
        onApply={(q, o, close) => { setQuery((cur) => ({ ...cur, ...q })); setOp(o); setSelectedId(null); if (close) setSheet(null) }} onClose={() => setSheet(null)} />
    </div>
  )
}

function IconBtn({ label, badge, onClick, children, boxed }: { boxed?: boolean; label: string; badge?: string | null; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className={clsx('relative grid shrink-0 place-items-center text-text', boxed ? 'size-12 rounded-xl border-2 border-border bg-card active:bg-surface2' : 'size-10 rounded-full hover:bg-surface2 tablet:size-9')}>
      {children}
      {badge && <span className="absolute -top-0.5 -right-0.5 rounded-full bg-primary px-1.5 text-xs font-bold text-white">{badge}</span>}
    </button>
  )
}

function CountChip({ label, count, icon, selected, onClick }: { label: string; count?: number | null; icon?: React.ReactNode; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick}
      className={clsx('inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-semibold whitespace-nowrap active:scale-[0.96]', selected ? 'bg-text text-white' : 'bg-surface2 text-text')}>
      {icon}{label}{count !== undefined && <b>{count == null ? '—' : count}</b>}
    </button>
  )
}

/** StockStatusQuickChips. Non-selected counts hide (—) while filters are active. */
function StatusChips({ selected, counts, filtersActive, error, onRetry, onSelect, deliveryPending, deliverySel, onDelivery }: {
  deliveryPending: number; deliverySel: boolean; onDelivery: () => void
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
      {deliverySel && <CountChip label="Pending truck" icon={<Truck className="size-4" />} count={deliveryPending} selected={deliverySel} onClick={onDelivery} />}
      {selected === 'not_counted' && (
        <CountChip label="Not checked" icon={<Package className="size-4" />} count={c(counts?.not_counted, selected === 'not_counted')} selected={selected === 'not_counted'} onClick={() => onSelect('not_counted')} />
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

const COL = 'w-[3.25rem] shrink-0 tablet:w-20 desktop:w-[4.75rem] xl:w-24'
const TH = 'text-[11px] font-semibold text-body tablet:text-xs'
/** StockWarehouseTableHeader. */
function TableHeader() {
  return (
    <div className="flex items-center border-y border-border bg-white/60 tablet:rounded-t-2xl tablet:border-x">
      <div className={clsx('flex-1 py-2 pr-1 pl-4 tablet:px-3', TH)}>Item</div>
      <div className={clsx(COL, 'py-2 text-center', TH)} title="Purchased and received">System</div>
      <div className={clsx(COL, 'py-2 text-center', TH)} title="On the shelf, checked by staff">Physical</div>
      <div className={clsx(COL, 'py-2 text-center', TH)} title="System minus Physical: sold or missing"><span className="tablet:hidden">Diff</span><span className="hidden tablet:inline">Difference</span></div>
      <div className={clsx(COL, 'py-2 text-center', TH)} title="What to order, or what is on the way">Order</div>
    </div>
  )
}

/** Mouse only: the rest of the item's details after a short pause on the row. */
function HoverDetails({ item, up, staff }: { item: Obj; up: boolean; staff: boolean }) {
  const unit = rowUnit(item)
  const q = (v: unknown) => `${formatStockQtyForUnit(unit, Number(v) || 0)} ${unit}`
  const at = shortRelative(item.last_purchase_at, new Date())
  const rows: [string, string][] = ([
    ['Code', String(item.item_code ?? '')],
    ['Rack', String(item.rack_location ?? '')],
    ['Group', [item.category_name, item.subcategory_name].filter(Boolean).join(' · ')],
    ['Reorder level', Number(item.reorder_level) > 0 ? q(item.reorder_level) : 'Not set'],
    ['On the way', Number(item.pending_delivery_qty) > 0 ? q(item.pending_delivery_qty) : ''],
    ['Last purchase', at ? [at, item.last_purchase_human_id].filter(Boolean).join(' · ') : ''],
    ['Supplier', staff ? '' : String(item.supplier_name ?? item.last_supplier_name ?? '')],
  ] as [string, string][]).filter(([, v]) => v)
  return (
    <div role="tooltip" data-testid="stock-hover" className={clsx('pointer-events-none absolute left-3 z-30 w-80 max-w-[90%] rounded-xl border border-border bg-card p-3 shadow-xl', up ? 'bottom-full mb-1' : 'top-full mt-1')}>
      <p className="mb-1 font-bold break-words text-text">{String(item.name ?? '')}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">{rows.map(([k, v]) => <Fragment key={k}><dt className="text-muted">{k}</dt><dd className="min-w-0 text-right font-semibold break-words text-text">{v}</dd></Fragment>)}</dl>
    </div>
  )
}

/** StockWarehouseRow. */
function StockRow({ item, first, selected, staff, onTap, onOrder }: { item: Obj; first: boolean; selected: boolean; staff: boolean; onTap: (field?: CardField) => void; onOrder?: (id: string, qty: number) => void }) {
  const tone = statusTone(item)
  const name = String(item.name ?? 'item')
  const diff = stockDiff(item)
  const unit = rowUnit(item)
  const [hover, setHover] = useState<'up' | 'down' | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const enter = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    const up = e.clientY > window.innerHeight * 0.6
    timer.current = setTimeout(() => setHover(up ? 'up' : 'down'), 650)
  }
  const leave = () => { clearTimeout(timer.current); setHover(null) }
  return (
    <div data-testid="stock-row" onPointerEnter={enter} onPointerLeave={leave} onClick={() => { leave(); onTap() }} aria-current={selected || undefined}
      className={clsx('relative flex min-h-12 w-full cursor-pointer items-stretch border-b border-border/70 text-left transition-colors', first && 'border-t-0', selected ? 'bg-primary-soft' : 'bg-card hover:bg-white active:bg-primary-soft')}>
      <button type="button" aria-label={`Open ${name}, ${statusLabel(item)}`} className="pointer-events-none absolute inset-0 focus-visible:ring-2 focus-visible:ring-primary" />
      <div className="min-w-0 flex-1 self-center py-1 pr-1 pl-4 tablet:px-3">
        <p className="line-clamp-3 text-[14px] leading-[1.15rem] font-semibold break-words text-text tablet:text-[15px]" data-testid="stock-row-name">{name}</p>
        <p className="hidden truncate text-[13px] leading-4 text-muted tablet:block">{neverStocked(item) ? statusLabel(item) : <>{tone !== 'success' && <b className={clsx('font-bold', TONE_TEXT[tone])}>{statusLabel(item)} · </b>}{countedLine(item)}</>}</p>
      </div>
      <Metric primary={systemCellLabel(item)} cls="text-text" testid="stock-cell-system" action={staff ? undefined : `Change System stock of ${name}`} onEdit={() => { leave(); onTap('system') }} />
      <Metric primary={diff == null ? '—' : inHandLabel(item)} cls={diff == null ? 'text-muted' : tone === 'success' ? 'text-text' : TONE_TEXT[tone]} testid="stock-cell-hand" action={`Change Physical stock of ${name}`} onEdit={() => { leave(); onTap('physical') }} />
      <Metric primary={diff == null ? '—' : formatStockQtyForUnit(unit, Math.abs(diff))} sub={diff == null || Math.abs(diff) < 0.001 ? undefined : diff > 0 ? 'sold/missing' : 'extra'} cls={diff == null || Math.abs(diff) < 0.001 ? 'text-muted' : diff < 0 ? 'text-error' : 'text-text'} testid="stock-cell-diff" />
      <PlanMetric item={item} onOrder={onOrder} />
      {hover && <HoverDetails item={item} up={hover === 'up'} staff={staff} />}
    </div>
  )
}
/** Purchase plan cell: goods on the way, or what to order (tap opens a filled-in purchase; not for staff). */
function PlanMetric({ item, onOrder }: { item: Obj; onOrder?: (id: string, qty: number) => void }) {
  const p = planCell(item)
  if (p.kind === 'order' && onOrder) {
    return (
      <span className={clsx(COL, 'flex items-center justify-center px-0.5')} data-testid="stock-cell-plan">
        <button type="button" aria-label={`Order ${String(item.name ?? 'item')}`} data-testid="stock-plan-order"
          onClick={(e) => { e.stopPropagation(); onOrder(String(item.id), p.qty) }}
          className="relative z-10 flex min-h-10 w-full flex-col items-center justify-center rounded-lg bg-primary px-0.5 text-center leading-tight text-white active:scale-95">
          {p.qty > 0 ? <><span className="text-[17px] font-bold">{p.primary}</span><span className="hidden text-[11px] leading-3 font-semibold tablet:block">{p.sub}</span></> : <span className="text-xs font-bold tablet:text-sm">{p.primary}</span>}
        </button>
      </span>
    )
  }
  return <Metric primary={p.primary} sub={p.sub} cls={p.kind === 'pending' ? 'text-info' : p.kind === 'order' ? 'text-error' : 'text-muted'} testid="stock-cell-plan" />
}
function Metric({ primary, sub, cls, testid, action, onEdit }: { primary: string; sub?: string; cls: string; testid: string; action?: string; onEdit?: () => void }) {
  const body = (
    <span data-testid={testid} className="flex max-w-full flex-col items-center">
      <span className="flex max-w-full items-center gap-1"><span className="truncate text-[17px] leading-5 font-bold tablet:text-[19px]">{primary}</span>{action && <Pencil aria-hidden className="hidden size-3 shrink-0 text-primary tablet:block" />}</span>
      {sub && <span className="hidden text-[11px] leading-3 font-semibold whitespace-nowrap tablet:block">{sub}</span>}
    </span>
  )
  const box = clsx(COL, 'flex flex-col items-center justify-center px-0.5 text-center', cls)
  return action
    ? <button type="button" aria-label={action} onClick={(e) => { e.stopPropagation(); onEdit?.() }} className={clsx(box, 'relative z-10 min-h-11 rounded-lg hover:bg-primary-soft active:bg-primary-soft')}>{body}</button>
    : <span className={box}>{body}</span>
}

/** StockChangesTab. */
function StockChangesTab({ bid, period }: { bid: string; period: HomePeriod }) {
  const filter = useFeedFilter((s) => s.filter)
  const setFilter = useFeedFilter((s) => s.set)
  const openCard = useItemCard((s) => s.open)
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
          <Empty title={filter === 'todayPhysical' ? 'No physical stock checked today' : 'No stock activity'}
            sub={filter === 'todayPhysical' ? 'It shows here after staff save physical stock.' : label.toLowerCase() === 'all time' ? 'Nothing logged yet.' : `Nothing logged for ${label}. Try a wider period.`}
            action="Refresh" onAction={() => void feed.refetch()} />
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-xl border-2 border-border bg-card">
            {rows.map((r, i) => {
              const v = feedRowView(r)
              const Icon = v.physical ? Package : v.up ? ArrowUp : ArrowDown
              return (
                <li key={String(r.id ?? i)}>
                  <button type="button" data-testid="stock-change-row" disabled={!v.itemId}
                    onClick={() => { if (v.itemId) openCard({ id: v.itemId, name: v.name }) }}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-surface2 disabled:cursor-default">
                    <span className={clsx('grid size-10 shrink-0 place-items-center rounded-full bg-surface2', TONE_TEXT[v.tone])}><Icon className="size-5" /></span>
                    <span className="min-w-0 flex-1"><b className="line-clamp-2 text-text">{v.name}</b><span className="block text-sm text-body">{v.subtitle}</span></span>
                    <b className={clsx('shrink-0 text-lg', TONE_TEXT[v.tone])}>{v.trailing}</b>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
    </div>
  )
}
