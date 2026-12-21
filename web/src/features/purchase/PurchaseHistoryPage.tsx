/** Port of features/purchase/presentation/purchase_home_page.dart (Purchase History). */
import { useQueryClient } from '@tanstack/react-query'
import { CalendarDays, CheckCheck, ChevronRight, Filter, History, Home, ListChecks, MoreVertical, Plus, RefreshCw, Search, Share2, Trash2, Truck, X } from '@/ui/icons'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ApiError } from '@/api/client'
import { useBusinessId, usePermission, useIsStaff, useSession } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { useAnalyticsRange } from '@/state/analyticsRange'
import { Button, confirm, EmptyState, SkeletonList, toast, useBreakpoint } from '@/ui'
import { deleteTradePurchase, getTradePurchase, HISTORY_FETCH_LIMIT, markPurchasePaid } from './api'
import { FiltersSheet, inferPreset, PeriodSheet, presetRange, type PeriodPreset } from './components/HistorySheets'
import { formatInr0, PurchaseRow } from './components/PurchaseRow'
import { buildGroupedHistory, exportCsv, overdueCount, visibleSorted } from './domain/historyPipeline'
import { computeRangeStats, formatRangePackLine } from './domain/packDisplay'
import { localWipDraft } from './domain/purchaseDraft'
import { parseTradePurchase, withOptimisticMarkedPaid, type TradePurchase } from './domain/tradePurchase'
import { invalidatePurchases, purchaseKeys, usePurchaseHistory } from './queries'
import { hasAdvancedFilters, filtersFromRoute, useHistoryFilters } from './state/historyFilters'
import { commitPurchaseStockFromList, useCommitCtx } from './stockCommit'

const PurchaseDetailView = lazy(() => import('./PurchaseDetailPage').then((m) => ({ default: m.PurchaseDetailView })))
const sharePurchasePdf = () => import('./pdf/purchasePdf').then((m) => m.sharePurchasePdf)

function compactInr(n: number) {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(1)}Cr`
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`
  if (n >= 1e3) return `₹${(n / 1e3).toFixed(1)}k`
  return formatInr0(n)
}
const dMMM = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

const CHIPS: [string, typeof Truck | null, string][] = [
  ['all', null, 'All'], ['due', null, 'Due'], ['paid', null, 'Paid'], ['draft', null, 'Draft'],
  ['pending_delivery', Truck, 'Undelivered'], ['delivery_stuck', null, 'Stuck'], ['delivery_stale', History, 'Stale'], ['received', CheckCheck, 'Done'],
]

export default function PurchaseHistoryPage() {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const bp = useBreakpoint()
  const canEdit = usePermission('purchase_edit')
  const isStaff = useIsStaff()
  const business = useSession((s) => s.business)
  const commitCtx = useCommitCtx(bid)
  const f = useHistoryFilters()
  const { range, setRange } = useAnalyticsRange()
  const hist = usePurchaseHistory()
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [pendingDelete, setPendingDelete] = useState<Set<string>>(new Set())
  const [patches, setPatches] = useState<Record<string, TradePurchase>>({})
  const [search, setSearch] = useState(f.search)
  const [searchFocus, setSearchFocus] = useState(false)
  const [periodOpen, setPeriodOpen] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [customPreset, setCustomPreset] = useState(false)
  const narrowHeader = typeof window !== 'undefined' && window.matchMedia('(max-width: 519px)').matches
  const desktop = bp === 'desktop' && !selectMode
  const preset: PeriodPreset = customPreset ? 'custom' : inferPreset(range)

  // _syncFilterFromRoute: route ?filter= / ?delivery_status= drive the chips.
  const routeKey = `${params.get('filter') ?? ''}|${params.get('delivery_status') ?? ''}`
  useEffect(() => {
    const r = filtersFromRoute(params)
    useHistoryFilters.getState().set(r.undeliveredSort === undefined ? { primary: r.primary, secondary: r.secondary } : r)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey])

  // 300 ms search debounce.
  useEffect(() => {
    const t = window.setTimeout(() => useHistoryFilters.getState().set({ search: search.trim() }), 300)
    return () => window.clearTimeout(t)
  }, [search])

  const items = useMemo(() => hist.items.map((p) => patches[p.id] ?? p), [hist.items, patches])
  const visible = useMemo(
    () => visibleSorted(items, { ...f, pendingDeleteIds: pendingDelete }),
    [items, f, pendingDelete],
  )
  const grouped = useMemo(() => buildGroupedHistory(visible), [visible])
  const stats = useMemo(() => computeRangeStats(hist.items, range.from, range.to), [hist.items, range])
  const overdue = useMemo(() => overdueCount(hist.items), [hist.items])
  const hasAdv = hasAdvancedFilters(f)
  const selectedId = desktop ? (f.selectedId && visible.some((p) => p.id === f.selectedId) ? f.selectedId : visible[0]?.id ?? null) : null
  const seed = selectedId ? visible.find((p) => p.id === selectedId) ?? null : null

  // Infinite scroll: loadMore within 300px of the end.
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver((es) => {
      if (es[0]?.isIntersecting && hist.hasNextPage && !hist.isFetchingNextPage) void hist.fetchNextPage()
    }, { rootMargin: '300px' })
    io.observe(el)
    return () => io.disconnect()
  }, [hist])

  const go = (key: string) => void navigate(key === 'all' ? '/purchase' : `/purchase?filter=${key}`)
  const selectPrimary = (key: string) => {
    f.set({ primary: key, secondary: null, undeliveredSort: key === 'pending_delivery' })
    go(key)
  }
  const selectSecondary = (key: string) => {
    f.set({ primary: 'all', secondary: key, undeliveredSort: false })
    void navigate(`/purchase?filter=${key}`)
  }
  const refresh = async () => {
    if (refreshing) return
    setRefreshing(true)
    try { await hist.refetch() } finally { setRefreshing(false) }
  }
  const clearAll = () => {
    setSearch('')
    f.clearAll()
    void navigate('/purchase')
  }

  const markPaid = async (p: TradePurchase) => {
    setPatches((m) => ({ ...m, [p.id]: withOptimisticMarkedPaid(p) }))
    try {
      await markPurchasePaid(bid, p.id)
      await invalidatePurchases(qc, bid)
      toast.success('Marked as paid ✓')
    } catch (e) {
      await hist.refetch().catch(() => undefined)
      toast.error(e instanceof ApiError ? friendlyApiError(e) : 'Could not mark purchase as paid. Try again.')
    } finally {
      setPatches((m) => { const n = { ...m }; delete n[p.id]; return n })
    }
  }
  const remove = async (p: TradePurchase) => {
    if (!(await confirm({ title: 'Delete purchase?', message: `Remove ${p.humanId}?`, confirmLabel: 'Delete', danger: true }))) return
    setPendingDelete((s) => new Set(s).add(p.id))
    try {
      await deleteTradePurchase(bid, p.id)
      await invalidatePurchases(qc, bid)
      toast.success('Deleted')
    } catch (e) {
      toast.error(e instanceof ApiError ? friendlyApiError(e) : 'Could not delete this purchase. Check your connection and try again.')
    } finally {
      setPendingDelete((s) => { const n = new Set(s); n.delete(p.id); return n })
    }
  }
  const bulkDelete = async () => {
    if (!selected.size) return
    if (!(await confirm({ title: `Delete ${selected.size} purchases?`, confirmLabel: 'Delete', danger: true }))) return
    const ids = [...selected]
    setPendingDelete((s) => new Set([...s, ...ids]))
    setSelectMode(false)
    setSelected(new Set())
    for (const id of ids) {
      try { await deleteTradePurchase(bid, id) } catch { setPendingDelete((s) => { const n = new Set(s); n.delete(id); return n }) }
    }
    await invalidatePurchases(qc, bid)
    setPendingDelete((s) => { const n = new Set(s); ids.forEach((i) => n.delete(i)); return n })
  }
  const exportSelected = async () => {
    const pick = visible.filter((p) => selected.has(p.id))
    if (!pick.length) return
    const text = exportCsv(pick)
    const subject = `Purchase export (${pick.length})`
    if (navigator.share) {
      try { await navigator.share({ title: subject, text }) } catch { /* user cancelled */ }
      return
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: 'purchases.csv' })
    a.click()
    URL.revokeObjectURL(url)
  }
  const share = async (p: TradePurchase) => {
    const run = async (): Promise<void> => {
      try {
        const fn = await sharePurchasePdf()
        // List rows come without lines (include_lines=false): load the full purchase first.
        const full = p.lines.length ? p : await qc.fetchQuery({
          queryKey: purchaseKeys.detail(bid, p.id),
          queryFn: async () => parseTradePurchase(await getTradePurchase(bid, p.id)),
          staleTime: 30_000,
        })
        const r = await fn(bid, full, business)
        if (r.ok) toast.success(r.message)
        else toast.error(r.message)
      } catch {
        toast.error('Failed to export PDF.')
      }
    }
    await run()
  }

  const onRowTap = (p: TradePurchase) => {
    if (selectMode) {
      setSelected((s) => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n })
    } else if (desktop) {
      f.set({ selectedId: p.id })
    } else {
      void navigate(`/purchase/detail/${p.id}`)
    }
  }

  const header = (
    <div className="flex min-h-[52px] items-center gap-1 max-tablet:pt-3">
      {selectMode ? (
        <>
          <p className="flex-1 font-extrabold">{selected.size} selected</p>
          <IconBtn label="Select all (filtered list)" onClick={() => { if (visible.length) { setSelectMode(true); setSelected(new Set(visible.map((p) => p.id))) } }}><ListChecks /></IconBtn>
          <IconBtn label="Export selected CSV" onClick={() => void exportSelected()}><Share2 /></IconBtn>
          <IconBtn label="Delete" onClick={() => void bulkDelete()}><Trash2 className="text-error" /></IconBtn>
          <IconBtn label="Cancel" onClick={() => { setSelectMode(false); setSelected(new Set()) }}><X /></IconBtn>
        </>
      ) : (
        <>
          <div className="min-w-0 flex-1">
            <h1 className="sr-only">Purchases</h1>
            {narrowHeader ? (
              <button type="button" aria-label={`Period ${dMMM(range.from)} to ${dMMM(range.to)}`} onClick={() => setPeriodOpen(true)} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-surface2 px-4 text-sm font-semibold text-text active:opacity-80">
                <CalendarDays className="size-4 text-muted" aria-hidden />{dMMM(range.from)} → {dMMM(range.to)}
              </button>
            ) : <p className="truncate text-base font-medium text-body">{dMMM(range.from)} → {dMMM(range.to)}</p>}
          </div>
          {!narrowHeader && <IconBtn label="Filter by period" onClick={() => setPeriodOpen(true)}><CalendarDays /></IconBtn>}
          <IconBtn label="More filters" onClick={() => setFiltersOpen(true)}>
            <span className="relative"><Filter />{hasAdv && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-error" data-testid="adv-badge" />}</span>
          </IconBtn>
          <div className="relative">
            <IconBtn label="More" onClick={() => setMenuOpen((o) => !o)}><MoreVertical /></IconBtn>
            {menuOpen && (
              <div role="menu" className="absolute right-0 z-30 mt-1 w-56 rounded-md border border-border bg-card py-1 shadow-lg" onClick={() => setMenuOpen(false)}>
                {narrowHeader && <MenuItem icon={CalendarDays} label="Change period" onClick={() => setPeriodOpen(true)} />}
                <MenuItem icon={RefreshCw} label="Refresh" onClick={() => void refresh()} />
                <MenuItem icon={ListChecks} label="Select purchases" onClick={() => setSelectMode(true)} />
              </div>
            )}
          </div>
          {/* Owners get New purchase in the shell's top bar and bottom bar; only staff (no such button there) get it here. */}
          {isStaff && (narrowHeader ? (
            <span className="hidden tablet:contents"><IconBtn label="New purchase" onClick={() => void navigate("/purchase/new")}><Plus /></IconBtn></span>
          ) : (
            <Button small icon={<Plus className="size-[18px]" />} onClick={() => void navigate('/purchase/new')}>New purchase</Button>
          ))}
        </>
      )}
    </div>
  )

  const metrics = !(searchFocus || search.trim()) && (
    <div className="flex min-h-9 min-w-0 flex-wrap items-center px-1 text-sm font-bold text-body tablet:my-0.5 tablet:min-h-12 tablet:rounded-[3px] tablet:border tablet:border-border tablet:bg-card tablet:px-2 tablet:text-base tablet:font-black" data-testid="history-metrics">
      <span className="text-primary">{stats.purchaseCount === 0 && stats.totalInr < 1e-6 ? '₹0' : compactInr(stats.totalInr)}</span>
      <Sep />
      {stats.purchaseCount > 0 && <><span>{formatRangePackLine(stats)}</span><Sep /></>}
      <span>{stats.purchaseCount} {stats.purchaseCount === 1 ? 'bill' : 'bills'}</span>
      {overdue > 0 && (
        <>
          <Sep />
          <button type="button" className="inline-flex items-center gap-1 text-error" onClick={() => selectSecondary('overdue')}>
            <span className="rounded-[10px] bg-error px-[5px] py-px text-white">{overdue}</span>Overdue
          </button>
        </>
      )}
    </div>
  )

  /** _LocalWipDraftHistoryRow (purchaseLocalWipDraftForHistoryProvider). */
  const wip = !selectMode && (f.primary === 'draft' || f.primary === 'all') ? localWipDraft(bid) : null
  const list = (
    <div>
      {wip && (
        <button type="button" data-testid="local-wip-draft" onClick={() => void navigate('/purchase/new?resumeDraft=true')}
          className="flex w-full items-center gap-3 border-b border-border bg-accent-soft px-3.5 py-3 text-left">
          <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-black text-accent-ink">Draft</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-extrabold text-text">{wip.titleLine}</span>
            <span className="block truncate text-sm text-muted">{wip.subtitle}</span>
          </span>
          <ChevronRight className="size-5 text-muted" />
        </button>
      )}
      <div className="max-tablet:overflow-hidden max-tablet:rounded-2xl max-tablet:border max-tablet:border-border">
      {grouped.map((e) =>
        e.kind === 'header' ? (
          <div key={`h-${e.label}`} className="bg-surface2 px-3.5 py-1 text-xs font-bold tracking-wide text-muted uppercase">{e.label}</div>
        ) : (
          <PurchaseRow
            key={e.purchase.id}
            p={e.purchase}
            selectMode={selectMode}
            selected={selected.has(e.purchase.id)}
            highlighted={desktop && selectedId === e.purchase.id}
            actions={{
              onTap: () => onRowTap(e.purchase),
              onLongPress: () => { setSelectMode(true); setSelected((s) => new Set(s).add(e.purchase.id)) },
              onEdit: () => void navigate(canEdit ? `/purchase/edit/${e.purchase.id}` : `/purchase/detail/${e.purchase.id}`),
              onMarkPaid: () => void markPaid(e.purchase),
              onMarkDelivered: () => void commitPurchaseStockFromList(commitCtx, e.purchase),
              onDelete: () => void remove(e.purchase),
              onShare: () => void share(e.purchase),
            }}
          />
        ),
      )}
      </div>
      <div ref={sentinel} className="h-24" />
    </div>
  )

  const empty = items.length === 0 ? (
    <EmptyState title="No purchases yet" message="Create a purchase to see it here. Search and filters apply once you have bills on file."
      action={<Button onClick={() => void navigate('/purchase/new')}>New purchase</Button>} />
  ) : (
    <EmptyState title="Filters hide all purchases"
      message={`Search or filters hide every one of your ${items.length} loaded purchases. Clear filters to see the list again.`}
      action={<Button onClick={clearAll}>Clear search &amp; filters</Button>} />
  )

  let body
  if (!bid || hist.isPending) body = <SkeletonList />
  else if (hist.isError && !hist.data) {
    const offline = hist.error instanceof ApiError && hist.error.status === 0
    body = (
      <EmptyState
        title={offline ? 'Showing saved purchases — reconnecting…' : 'Could not load purchases. Server error — tap to retry.'}
        message={offline ? 'Tap to retry.' : undefined}
        action={<Button onClick={() => void refresh()}>Retry</Button>}
      />
    )
  } else {
    body = (
      <>
        <div className="py-1">
          <label className="relative block">
            <span className="sr-only">Search purchases</span>
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted" aria-hidden />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onFocus={() => setSearchFocus(true)}
              onBlur={() => setSearchFocus(false)}
              placeholder="Search supplier, ID, items…"
              className="h-12 w-full rounded-xl border-2 border-border bg-card py-1 pr-2.5 pl-10 text-base placeholder:text-muted"
            />
          </label>
        </div>
        <div className="flex items-center justify-between gap-2">
          {!desktop ? metrics : <span />}
          <SyncPill error={hist.isError} />
        </div>
        <div className="chip-row py-1" role="group" aria-label="Purchase filters">
          {CHIPS.map(([k, Icon, label]) => (
            <FilterChip key={k} selected={f.secondary === null && f.primary === k} onClick={() => selectPrimary(k)} icon={Icon}>{label}</FilterChip>
          ))}
          <FilterChip selected={f.undeliveredSort} onClick={() => f.set({ undeliveredSort: !f.undeliveredSort })} icon={Truck}>Longest wait</FilterChip>
        </div>
        {(f.secondary !== null || hasAdv) && (
          <div className="chip-row py-1">
            {f.secondary !== null && <ActionChip onClick={() => selectPrimary('all')}>Status: {f.secondary} · Clear</ActionChip>}
            {hasAdv && <ActionChip onClick={f.clearAdvanced}>Clear advanced filters</ActionChip>}
          </div>
        )}
        {visible.length > 0 && (items.length !== visible.length || items.length >= HISTORY_FETCH_LIMIT) && (
          <p className="px-1 py-0.5 text-sm text-muted" data-testid="history-count">
            {items.length >= HISTORY_FETCH_LIMIT ? `Showing latest ${HISTORY_FETCH_LIMIT} · ${visible.length} match` : `${visible.length} of ${items.length}`}
          </p>
        )}
        {(refreshing || (hist.isFetching && !hist.isFetchingNextPage && !hist.isPending)) && <p className="py-1 text-center text-sm text-muted">↻ Refreshing…</p>}
        {desktop ? (
          <div className="flex h-[calc(100dvh-16rem)] min-h-[28rem] items-stretch gap-0 border-t border-border">
            <div className="min-w-0 flex-1 overflow-y-auto overscroll-contain border-r border-border" data-testid="history-list-pane">
              {metrics}
              {visible.length === 0 ? empty : list}
            </div>
            <div className="min-w-0 flex-1 overflow-y-auto overscroll-contain px-4" data-testid="history-detail-pane">
              {selectedId && (
                <Suspense fallback={<SkeletonList rows={4} />}>
                  <PurchaseDetailView purchaseId={selectedId} seed={seed} embedded />
                </Suspense>
              )}
            </div>
          </div>
        ) : visible.length === 0 ? empty : list}
      </>
    )
  }

  return (
    <div className="-mx-4 -mt-4 overflow-x-clip px-3">
      {header}
      {body}
      <PeriodSheet
        key={periodOpen ? 'open' : 'closed'}
        open={periodOpen}
        onClose={() => setPeriodOpen(false)}
        preset={preset}
        range={range}
        onPreset={(p) => { setCustomPreset(false); setRange(presetRange(p)) }}
        onCustom={(r) => { setCustomPreset(true); setRange(r) }}
      />
      {filtersOpen && (
        <FiltersSheet open onClose={() => setFiltersOpen(false)}
          onRoute={(k) => (k === 'paid' ? selectPrimary('paid') : selectSecondary(k))} />
      )}
    </div>
  )
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className="grid size-12 shrink-0 place-items-center rounded-md text-body hover:bg-surface2 [&_svg]:size-[22px]">
      {children}
    </button>
  )
}
function MenuItem({ icon: Icon, label, onClick }: { icon: typeof Home; label: string; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className="flex min-h-12 w-full items-center gap-3 px-3 text-left hover:bg-surface2">
      <Icon className="size-5" aria-hidden />{label}
    </button>
  )
}
function FilterChip({ selected, onClick, icon: Icon, children }: { selected: boolean; onClick: () => void; icon: typeof Truck | null; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick}
      className={selected
        ? 'inline-flex min-h-10 items-center gap-1.5 rounded-full bg-text text-white px-4 text-sm font-semibold'
        : 'inline-flex min-h-10 items-center gap-1.5 rounded-full bg-surface2 text-text px-4 text-sm font-semibold'}>
      {Icon && <Icon className="size-4" aria-hidden />}{children}
    </button>
  )
}
function ActionChip({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} className="min-h-10 rounded-lg border border-border bg-card px-3 text-base hover:bg-surface2">{children}</button>
}
const Sep = () => <span className="px-1.5 text-[#e0e0e0]" aria-hidden>|</span>

/** SyncStatusPill: Live / Showing saved data / Offline */
function SyncPill({ error }: { error: boolean }) {
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  const kind = !online ? 'Offline' : error ? 'Showing saved data' : 'Live'
  const color = kind === 'Live' ? '#16A34A' : kind === 'Offline' ? '#E53935' : '#F57C00'
  return (
    <p className="ml-auto shrink-0 py-0.5 text-sm font-semibold" style={{ color }} data-testid="sync-status-pill">{kind}</p>
  )
}
