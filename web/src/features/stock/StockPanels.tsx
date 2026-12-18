/**
 * Ports of stock widgets: stock_row_actions.dart (showStockRowActions), item_stock_metric_strip.dart,
 * stock_desktop_detail_pane.dart, operational_stock_filter_sheet.dart, stock_page._StockPeriodSheet.
 */
import { useQuickPurchase } from './QuickPurchase'
import { useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { Check, ClipboardCheck, Cpu, Info, Package, PackagePlus, ShoppingCart, SlidersHorizontal, Truck } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { listSuppliers } from '@/features/purchase/wizardApi'
import type { HomePeriod } from '@/features/home/homeData'
import { Button, Sheet, toast } from '@/ui'
import { useStockUpdateUi } from './stockUpdate'
import {
  categoryTypesIndex, deliveryIndicator, diffCellLabel, diffQty, diffTone, EMPTY_OP, formatStockQtyForUnit, ledgerQty, openingQty,
  pendingDeliveryQty, physicalCellLabel, physicalQty, purchasedQty, rowUnit, signedDiffLine, STOCK_PERIOD_OPTIONS, stockItemActivity,
  systemCellLabel, type Obj, type StockListQuery, type StockOperationalFilters, type StockSort, type StockStatus, type Tone,
} from './stockList'

export const TONE_TEXT: Record<Tone, string> = {
  muted: 'text-muted', success: 'text-success', error: 'text-error', warning: 'text-[#ea580c]', info: 'text-info', teal: 'text-[#0f766e]', primary: 'text-primary',
}
const NOT_MIGRATED = 'This stock action opens in the next migration step.'

/** Sheets that belong to later checklist rows (quick stock action / quick purchase / staff delivered detail). */
export function useStockItemActions(isStaff: boolean) {
  const navigate = useNavigate()
  const open = useStockUpdateUi((st) => st.open)
  return {
    updatePhysical: (it: Obj) => open({ item: it, mode: 'physical', allowSystem: !isStaff, skipInitialRefresh: true }),
    updateSystem: (it: Obj) => open({ item: it, mode: 'system', allowSystem: true, skipInitialRefresh: true }),
    addPurchase: (it: Obj) => useQuickPurchase.getState().open(it),
    deliveryDetails: (it: Obj) => toast.info(`${String(it.name ?? "Item")}: ${NOT_MIGRATED}`),
    viewActivity: (it: Obj) => { const id = String(it.id ?? ''); if (id) void navigate(`/catalog/item/${id}?tab=activity`) },
    isStaff,
  }
}

/** ItemStockMetricStrip. */
export function MetricStrip({ item }: { item: Obj }) {
  const unit = String(item.stock_unit ?? item.unit ?? 'piece')
  const pending = Number(item.total_pending_delivery_qty ?? item.pending_delivery_qty ?? 0) || 0
  const d = diffQty(item)
  const cells: [string, string, string, string][] = [
    ['System', systemCellLabel(item), 'text-info', 'ERP digital on-hand'],
    ['Physical', physicalCellLabel(item), TONE_TEXT.teal, 'Last warehouse count'],
    ['Pending', pending > 0.001 ? formatStockQtyForUnit(unit, pending) : '—', 'text-[#ea580c]', 'On order — not in system stock yet'],
    ['Difference', diffCellLabel(item), TONE_TEXT[diffTone(d)], 'Physical minus system'],
  ]
  return (
    <div className="grid grid-cols-4 gap-2" data-testid="stock-metric-strip">
      {cells.map(([label, value, color, tip]) => (
        <div key={label} title={tip} className="rounded-lg border border-border bg-surface2 px-2 py-2 text-center">
          <p className="text-sm font-bold text-muted">{label}</p>
          <p className={clsx('truncate text-lg font-black', color)}>{value}</p>
        </div>
      ))}
    </div>
  )
}

function ActionTile({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left font-semibold text-text hover:bg-surface2">
      <span className="text-primary">{icon}</span>{label}
    </button>
  )
}

/** showStockRowActions. */
export function StockRowActionsSheet({ item, onClose, isStaff }: { item: Obj | null; onClose: () => void; isStaff: boolean }) {
  const act = useStockItemActions(isStaff)
  const it = item ?? {}
  const delivered = item ? deliveryIndicator(item) === 'delivered' : false
  const run = (fn: (o: Obj) => void) => () => { onClose(); fn(it) }
  return (
    <Sheet open={!!item} onClose={onClose} title={String(it.name ?? 'Item')}>
      {item && (
        <div className="flex flex-col gap-3" data-testid="stock-row-actions">
          <div>
            <p className="text-xl font-extrabold text-text">{String(item.name ?? 'Item')}</p>
            <p className="font-bold text-body">{`System stock · ${formatStockQtyForUnit(rowUnit(item), ledgerQty(item))}`}</p>
          </div>
          <MetricStrip item={item} />
          <div className="flex flex-col">
            <ActionTile icon={<Package className="size-5" />} label="Update physical stock" onClick={run(act.updatePhysical)} />
            {!isStaff && <ActionTile icon={<Cpu className="size-5" />} label="Update system stock" onClick={run(act.updateSystem)} />}
            {isStaff && delivered && <ActionTile icon={<Truck className="size-5" />} label="Delivery details" onClick={run(act.deliveryDetails)} />}
            <ActionTile icon={<ShoppingCart className="size-5" />} label="Add purchase quantity" onClick={run(act.addPurchase)} />
            <ActionTile icon={<Info className="size-5" />} label="View item activity" onClick={run(act.viewActivity)} />
          </div>
        </div>
      )}
    </Sheet>
  )
}

/** StockDesktopDetailPane. */
export function StockDetailPane({ bid, item, isStaff }: { bid: string; item: Obj | null; isStaff: boolean }) {
  const navigate = useNavigate()
  const act = useStockItemActions(isStaff)
  const [more, setMore] = useState(false)
  const id = String(item?.id ?? '')
  const activity = useQuery({ queryKey: ['stock', bid, 'item-activity', id], queryFn: () => stockItemActivity(bid, id), enabled: !!id, staleTime: 30_000 })
  if (!item) {
    return (
      <aside className="flex flex-col items-center gap-2 rounded-xl border-2 border-border bg-card p-8 text-center" data-testid="stock-detail-pane">
        <p className="text-lg font-bold text-text">Select an item</p>
        <p className="text-body">Choose a row on the left to see stock metrics and recent activity.</p>
      </aside>
    )
  }
  const unit = rowUnit(item)
  const opening = openingQty(item)
  const purchased = purchasedQty(item)
  const pending = pendingDeliveryQty(item)
  const physical = physicalQty(item)
  const d = diffQty(item)
  const delivered = deliveryIndicator(item) === 'delivered'
  const q = (v: number) => `${formatStockQtyForUnit(unit, v)} ${unit}`
  const moreActions: [string, () => void][] = [
    ...(!isStaff ? [['Update system stock', () => act.updateSystem(item)] as [string, () => void]] : []),
    ...(isStaff && delivered ? [['Delivery details', () => act.deliveryDetails(item)] as [string, () => void]] : []),
    ['View item activity', () => act.viewActivity(item)],
    ...(!isStaff ? [['Set reorder', () => void navigate(`/catalog/item/${id}/edit`)] as [string, () => void]] : []),
    ['Full detail', () => void navigate(`/catalog/item/${id}`)],
  ]
  const events = (activity.data?.activity ?? []).slice(0, 8)
  const tile = (label: string, value: string, color: string) => (
    <div className="rounded-lg border border-border bg-surface2 px-3 py-2">
      <p className="text-sm font-bold text-muted">{label}</p>
      <p className={clsx('text-lg font-black', color)}>{value}</p>
    </div>
  )
  return (
    <aside className="flex flex-col gap-3 rounded-xl border-2 border-border bg-card p-4" data-testid="stock-detail-pane">
      <h2 className="text-xl font-extrabold text-text">{String(item.name ?? 'Item')}</h2>
      <dl className="flex flex-col gap-1">
        <div className="flex gap-2"><dt className="w-28 font-semibold text-muted">Opening</dt><dd className="font-bold text-text">{opening == null ? '—' : q(opening)}</dd></div>
        {!isStaff && <div className="flex gap-2"><dt className="w-28 font-semibold text-muted">Purchased</dt><dd className="font-bold text-text">{purchased == null ? '—' : q(purchased)}</dd></div>}
      </dl>
      <div className="grid grid-cols-2 gap-2">
        {tile('System', q(ledgerQty(item)), 'text-info')}
        {tile('Physical', physical == null ? '—' : q(physical), TONE_TEXT.teal)}
        {tile('Pending', pending == null || pending < 0.001 ? '—' : q(pending), 'text-warning')}
        {tile('Difference', signedDiffLine(d, unit), TONE_TEXT[diffTone(d)])}
      </div>
      <div className="relative flex flex-wrap gap-2">
        <Button small variant="secondary" icon={<ClipboardCheck className="size-4" />} onClick={() => act.updatePhysical(item)}>Verify physical</Button>
        {!isStaff && <Button small variant="secondary" icon={<PackagePlus className="size-4" />} onClick={() => act.addPurchase(item)}>New purchase</Button>}
        <Button small variant="ghost" aria-haspopup="menu" aria-expanded={more} onClick={() => setMore((v) => !v)}>More</Button>
        {more && (
          <div role="menu" className="absolute top-full right-0 z-10 mt-1 flex min-w-52 flex-col rounded-lg border border-border bg-card p-1 shadow-lg">
            {moreActions.map(([label, fn]) => (
              <button key={label} role="menuitem" type="button" className="min-h-11 rounded-md px-3 text-left font-semibold text-text hover:bg-surface2" onClick={() => { setMore(false); fn() }}>{label}</button>
            ))}
          </div>
        )}
      </div>
      <h3 className="pt-1 text-base font-extrabold text-text">Recent activity</h3>
      {activity.isLoading ? <p className="text-muted">Loading…</p>
        : activity.isError ? (
          <div className="flex flex-col items-start gap-2"><p className="font-bold text-text">Could not load activity</p><p className="text-body">Check your connection, then retry.</p><Button small variant="secondary" onClick={() => void activity.refetch()}>Retry</Button></div>
        ) : events.length === 0 ? (
          <div><p className="font-bold text-text">No recent activity</p><p className="text-body">Stock updates and purchases for this item will show here.</p></div>
        ) : (
          <ul className="flex flex-col divide-y divide-border" data-testid="stock-pane-activity">
            {events.map((e, i) => (
              <li key={String(e.id ?? i)} className="py-2">
                <p className="font-semibold text-text">{String(e.title ?? e.kind ?? '—')}</p>
                <p className="text-sm text-body">{String(e.actor_name ?? '')}</p>
              </li>
            ))}
          </ul>
        )}
    </aside>
  )
}

/** _StockPeriodSheet. */
export function StockPeriodSheet({ open, current, onPick, onClose }: { open: boolean; current: HomePeriod; onPick: (p: HomePeriod) => void; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Filter by period">
      <div className="flex flex-col">
        {STOCK_PERIOD_OPTIONS.map(([p, label, sub]) => (
          <button key={p} type="button" onClick={() => onPick(p)} aria-pressed={current === p}
            className="flex min-h-14 items-center gap-3 rounded-lg px-3 text-left hover:bg-surface2">
            <span className="flex-1"><span className="block font-bold text-text">{label}</span><span className="block text-sm text-body">{sub}</span></span>
            {current === p && <Check className="size-5 text-primary" />}
          </button>
        ))}
      </div>
    </Sheet>
  )
}

const SORTS: [StockSort, string][] = [['name', 'Name A–Z'], ['stock_asc', 'Stock ↑'], ['stock_desc', 'Stock ↓'], ['recent', 'Recent']]
const UNITS = ['BAG', 'KG', 'BOX', 'TIN', 'PIECE']

/** showOperationalStockFilter / _OperationalFilterBody. */
export function StockFilterSheet({ open, bid, isStaff, query, op, onApply, onClose }: {
  open: boolean; bid: string; isStaff: boolean; query: StockListQuery; op: StockOperationalFilters
  onApply: (q: Partial<StockListQuery>, op: StockOperationalFilters, close: boolean) => void; onClose: () => void
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Filters">
      {open && <FilterBody bid={bid} isStaff={isStaff} query={query} op={op} onApply={onApply} onClose={onClose} />}
    </Sheet>
  )
}
function FilterBody({ bid, isStaff, query, op, onApply, onClose }: {
  bid: string; isStaff: boolean; query: StockListQuery; op: StockOperationalFilters
  onApply: (q: Partial<StockListQuery>, op: StockOperationalFilters, close: boolean) => void; onClose: () => void
}) {
  const navigate = useNavigate()
  const [sort, setSort] = useState<StockSort>(query.sort)
  const [status, setStatus] = useState<StockStatus>(query.status)
  const [sub, setSub] = useState(query.subcategory)
  const [supplier, setSupplier] = useState(query.supplier)
  const [f, setF] = useState<StockOperationalFilters>(op)
  const types = useQuery({ queryKey: ['catalog', bid, 'types-index'], queryFn: () => categoryTypesIndex(bid), staleTime: 300_000 })
  const suppliers = useQuery({ queryKey: ['suppliers', bid], queryFn: () => listSuppliers(bid), staleTime: 60_000, enabled: true })
  const subOptions = [...new Set((types.data ?? []).map((t) => String(t.name ?? '').trim()).filter(Boolean))].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
  const supOptions = (suppliers.data ?? []).map((s) => String(s.name ?? '').trim()).filter(Boolean).sort()
  const apply = () => onApply({ sort, status, category: '', supplier, subcategory: sub.trim(), purchasedInPeriod: f.purchasedInPeriodOnly, page: 1 }, f, true)
  const clear = () => {
    onApply({ category: '', subcategory: '', supplier: '', status: 'all', sort: 'name', page: 1 }, EMPTY_OP, false)
    setSort('name'); setStatus('all'); setSub(''); setSupplier(''); setF(EMPTY_OP)
  }
  const toggle = (k: keyof Omit<StockOperationalFilters, 'unit'>, label: string) => (
    <label className="flex min-h-12 items-center justify-between gap-3 font-semibold text-text">
      {label}
      <input type="checkbox" role="switch" className="size-6 accent-primary" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />
    </label>
  )
  const sel = 'min-h-12 w-full rounded-lg border-2 border-border bg-card px-3 text-base text-text'
  return (
    <div className="flex flex-col gap-3" data-testid="stock-filter-sheet">
      <p className="font-bold text-muted">Stock status</p>
      <div className="flex flex-wrap gap-2">
        {([['Low', 'low'], ['Critical', 'critical'], ['Out', 'out']] as [string, StockStatus][]).map(([l, v]) => (
          <button key={v} type="button" aria-pressed={status === v} onClick={() => setStatus(status === v ? 'all' : v)}
            className={clsx('min-h-11 rounded-full border-2 px-4 font-semibold', status === v ? 'border-primary bg-primary-soft text-primary' : 'border-border text-body')}>{l}</button>
        ))}
      </div>
      {toggle('reorderOnly', 'Reorder only')}
      {toggle('purchasedInPeriodOnly', 'Purchased in period')}
      {toggle('missingBarcodeOnly', 'Missing barcode')}
      {toggle('missingItemCodeOnly', 'Missing item code')}
      <label className="flex flex-col gap-1 font-bold text-muted">Subcategory
        {types.isError ? (
          <span className="flex items-center gap-2 font-normal text-body">Could not load subcategories <Button small variant="ghost" onClick={() => void types.refetch()}>Retry</Button></span>
        ) : (
          <select className={sel} value={sub} onChange={(e) => setSub(e.target.value)} aria-label="Subcategory">
            <option value="">All subcategories</option>
            {subOptions.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )}
      </label>
      <label className="flex flex-col gap-1 font-bold text-muted">Supplier
        {suppliers.isError ? (
          <span className="flex items-center gap-2 font-normal text-body">Could not load suppliers <Button small variant="ghost" onClick={() => void suppliers.refetch()}>Retry</Button></span>
        ) : (
          <select className={sel} value={supplier} onChange={(e) => setSupplier(e.target.value)} aria-label="Supplier">
            <option value="">All suppliers</option>
            {supOptions.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )}
      </label>
      {!isStaff && <Button small variant="ghost" className="self-start" onClick={() => { onClose(); void navigate('/contacts') }}>+ Add supplier</Button>}
      <p className="font-bold text-muted">Unit</p>
      <div className="flex flex-wrap gap-2">
        {UNITS.map((u) => {
          const on = f.unit === u.toLowerCase()
          return <button key={u} type="button" aria-pressed={on} onClick={() => setF({ ...f, unit: on ? '' : u.toLowerCase() })}
            className={clsx('min-h-11 rounded-full border-2 px-4 font-semibold', on ? 'border-primary bg-primary-soft text-primary' : 'border-border text-body')}>{u}</button>
        })}
      </div>
      <label className="flex flex-col gap-1 font-bold text-muted">Sort
        <select className={sel} value={sort} onChange={(e) => setSort(e.target.value as StockSort)} aria-label="Sort">
          {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      <div className="sticky bottom-0 flex flex-wrap gap-2 border-t border-border bg-card pt-3">
        <Button onClick={apply}>Apply</Button>
        <Button variant="ghost" onClick={clear}>Clear advanced</Button>
        {!isStaff && <Button variant="secondary" icon={<SlidersHorizontal className="size-4" />} onClick={() => { onClose(); toast.info(NOT_MIGRATED) }}>Barcode bulk print</Button>}
      </div>
    </div>
  )
}

