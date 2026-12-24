/**
 * Stock page panels: desktop detail pane, period sheet and filter sheet.
 */
import { useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { Check, SlidersHorizontal } from '@/ui/icons'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { listSuppliers } from '@/features/purchase/wizardApi'
import type { HomePeriod } from '@/features/home/homeData'
import { Button, Select, Sheet, SkeletonList } from '@/ui'
import { ItemStockCard } from './ItemStockCard'
import type { CardField } from './stockUpdate'
import {
  categoryTypesIndex, EMPTY_OP, STOCK_PERIOD_OPTIONS, stockItemActivity, type Obj, type StockListQuery, type StockOperationalFilters, type StockSort,
  type StockStatus,
} from './stockList'

/** Desktop right pane: the same card as the phone sheet, plus recent activity. */
export function StockDetailPane({ bid, item, focus }: { bid: string; item: Obj | null; focus?: { field?: CardField; n: number } }) {
  const id = String(item?.id ?? '')
  const activity = useQuery({ queryKey: ['stock', bid, 'item-activity', id], queryFn: () => stockItemActivity(bid, id), enabled: !!id, staleTime: 30_000 })
  if (!item) {
    return (
      <aside className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-card p-8 text-center" data-testid="stock-detail-pane">
        <p className="text-lg font-bold text-text">Select an item</p>
        <p className="text-body">Choose a row on the left to count or edit it.</p>
      </aside>
    )
  }
  const events = (activity.data?.activity ?? []).slice(0, 6)
  return (
    <aside className="flex max-h-[calc(100dvh-10.5rem)] flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-card p-4" data-testid="stock-detail-pane">
      <ItemStockCard key={`${id}:${focus?.n ?? 0}`} item={item} field={focus?.field} showName />
      <h3 className="pt-1 text-base font-extrabold text-text">Recent activity</h3>
      {activity.isLoading ? <SkeletonList rows={3} />
        : activity.isError ? <div className="flex items-center gap-2"><p className="flex-1 text-body">Could not load activity.</p><Button small variant="secondary" onClick={() => void activity.refetch()}>Retry</Button></div>
        : events.length === 0 ? <p className="text-body">Counts and purchases for this item will show here.</p>
        : (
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
    open ? <FilterBody bid={bid} isStaff={isStaff} query={query} op={op} onApply={onApply} onClose={onClose} /> : null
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
  return (
    <Sheet open onClose={onClose} title="Filters" footer={<div className="flex gap-2"><Button variant="secondary" onClick={clear}>Clear</Button><Button block onClick={apply}>Apply</Button></div>}>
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
      {types.isError
        ? <p className="flex items-center gap-2 text-body">Could not load subcategories <Button small variant="ghost" onClick={() => void types.refetch()}>Retry</Button></p>
        : <Select label="Subcategory" value={sub} onChange={(e) => setSub(e.target.value)} options={[{ value: '', label: 'All subcategories' }, ...subOptions.map((o) => ({ value: o, label: o }))]} />}
      {suppliers.isError
        ? <p className="flex items-center gap-2 text-body">Could not load suppliers <Button small variant="ghost" onClick={() => void suppliers.refetch()}>Retry</Button></p>
        : <Select label="Supplier" value={supplier} onChange={(e) => setSupplier(e.target.value)} options={[{ value: '', label: 'All suppliers' }, ...supOptions.map((o) => ({ value: o, label: o }))]} />}
      {!isStaff && <Button small variant="ghost" className="self-start" onClick={() => { onClose(); void navigate('/contacts') }}>+ Add supplier</Button>}
      <p className="font-bold text-muted">Unit</p>
      <div className="flex flex-wrap gap-2">
        {UNITS.map((u) => {
          const on = f.unit === u.toLowerCase()
          return <button key={u} type="button" aria-pressed={on} onClick={() => setF({ ...f, unit: on ? '' : u.toLowerCase() })}
            className={clsx('min-h-11 rounded-full border-2 px-4 font-semibold', on ? 'border-primary bg-primary-soft text-primary' : 'border-border text-body')}>{u}</button>
        })}
      </div>
      <Select label="Sort" value={sort} onChange={(e) => setSort(e.target.value as StockSort)} options={SORTS.map(([value, label]) => ({ value, label }))} />
      {!isStaff && <Button variant="ghost" className="self-start" icon={<SlidersHorizontal className="size-4" />} onClick={() => { onClose(); void navigate('/barcode/bulk-print') }}>Print labels in bulk</Button>}
    </div>
    </Sheet>
  )
}
