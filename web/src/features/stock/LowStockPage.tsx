/** Port of low_stock_dashboard_page.dart + low_stock_category_tree/compact_item_row/item_detail_sheet (/stock/low-stock, /staff/low-stock). */
import { QuickPurchaseHost } from '@/features/stock/QuickPurchase'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { ChevronDown, ChevronUp, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { api, ApiError, bizPath } from '@/api/client'
import { useBusinessId, useIsStaff } from '@/auth/session'
import { ReorderSheet } from '@/features/item/ItemDetailPage'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, Chip, EmptyState, ErrorState, PageHeader, Sheet, SkeletonList, toast } from '@/ui'
import { purchaseLink } from '@/features/purchase/links'
import { formatStockQtyForUnit, formatStockQtyNumber, suggestOrderQty } from './stockList'
import { useStockUpdateUi } from './stockUpdate'
import { StockUpdateSheet } from './StockUpdateSheet'

type Obj = Record<string, unknown>
export type LowTab = 'allLow' | 'outOfStock' | 'purchasedInPeriod' | 'pendingOrder' | 'pendingDelivery'
export const LOW_TABS: [LowTab, string][] = [['allLow', 'All'], ['outOfStock', 'Out'], ['purchasedInPeriod', 'Bought'], ['pendingOrder', 'Pending'], ['pendingDelivery', 'Delivery']]
const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function lowTabFromFilter(raw: string | null): LowTab {
  switch (raw?.trim().toLowerCase()) {
    case 'out': return 'outOfStock'
    case 'purchased': case 'bought': return 'purchasedInPeriod'
    case 'pending': return 'pendingOrder'
    case 'delivery': case 'pending_delivery': case 'pending-delivery': return 'pendingDelivery'
    default: return 'allLow'
  }
}
export function lowItemPendingDelivery(it: Obj): boolean {
  if ((Number(it.pending_delivery_qty) || 0) > 0.001) return true
  return it.has_pending_order === true && it.last_purchase_delivered === false
}
export function lowItemNeedsAttention(it: Obj): boolean {
  const st = String(it.stock_status ?? '').toLowerCase()
  const stock = num(it.current_stock), reorder = num(it.reorder_level)
  if (lowItemPendingDelivery(it)) return true
  return st === 'low' || st === 'critical' || st === 'out' || stock <= 0 || (reorder > 0 && stock <= reorder)
}
export function lowMatchesTab(it: Obj, tab: LowTab): boolean {
  const st = String(it.stock_status ?? '').toLowerCase()
  const stock = num(it.current_stock)
  const pending = it.has_pending_order === true
  switch (tab) {
    case 'pendingOrder': return pending
    case 'outOfStock': return stock <= 0 || st === 'out'
    case 'purchasedInPeriod': return lowItemNeedsAttention(it) && (num(it.period_purchased_qty) > 0 || pending)
    case 'pendingDelivery': return lowItemPendingDelivery(it)
    case 'allLow': return lowItemNeedsAttention(it)
  }
}
const hay = (it: Obj) => [it.name, it.category_name, it.subcategory_name, it.item_code, it.supplier_name, it.last_purchase_human_id].filter((x): x is string => typeof x === 'string').join(' ').toLowerCase()
export function filterLowItems(items: Obj[], tab: LowTab, search: string, sub: string): Obj[] {
  const q = search.trim().toLowerCase()
  return items.filter((it) => lowMatchesTab(it, tab) && (!sub || str(it.subcategory_name).toLowerCase() === sub.toLowerCase()) && (!q || hay(it).includes(q)))
}
export function groupLow(items: Obj[]): [string, Obj[]][] {
  const m = new Map<string, Obj[]>()
  for (const it of items) { const c = str(it.category_name) || 'Unknown'; if (!m.has(c)) m.set(c, []); m.get(c)!.push(it) }
  return [...m].sort(([a], [b]) => a.localeCompare(b))
}

export default function LowStockPage() {
  const bid = useBusinessId()
  const staff = useIsStaff()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [sp] = useSearchParams()
  const [tab, setTab] = useState<LowTab>(lowTabFromFilter(sp.get('filter')))
  const [search, setSearch] = useState('')
  const [sub, setSub] = useState('')
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [detail, setDetail] = useState<Obj | null>(null)
  const [informed, setInformed] = useState<Set<string>>(new Set())
  const [reorder, setReorder] = useState<Obj | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [groupSheet, setGroupSheet] = useState(false)
  const updateReq = useStockUpdateUi((s) => s.req)
  const openUpdate = useStockUpdateUi((s) => s.open)
  const closeUpdate = useStockUpdateUi((s) => s.close)

  const [qs, setQs] = useState('')
  useEffect(() => { const t = setTimeout(() => setQs(search.trim()), 250); return () => clearTimeout(t) }, [search])
  const key = ['stock', bid, 'low-ops', qs] as const
  const q = useQuery({
    queryKey: key, enabled: !!bid, staleTime: 30_000, refetchInterval: 30_000, refetchIntervalInBackground: false,
    queryFn: async ({ signal }) => {
      const r = await api<{ items?: Obj[] }>(bizPath(bid, '/stock/low-stock/operations'), { signal, query: { page: 1, per_page: 200, filter: 'all', sort: 'priority', q: qs || undefined } })
      return r.items ?? []
    },
  })
  const all = useMemo(() => q.data ?? [], [q.data])
  const counts = useMemo(() => Object.fromEntries(LOW_TABS.map(([t]) => [t, all.filter((it) => lowMatchesTab(it, t)).length])) as Record<LowTab, number>, [all])
  const subs = useMemo(() => [...new Set(all.map((it) => str(it.subcategory_name)).filter(Boolean))].sort(), [all])
  const shown = useMemo(() => filterLowItems(all, tab, search, sub), [all, tab, search, sub])
  const groups = useMemo(() => groupLow(shown), [shown])
  const orderLink = (it: Obj) => purchaseLink([str(it.id)], { qty: suggestOrderQty(it) })
  const pickedItems = useMemo(() => all.filter((it) => picked.has(str(it.id))), [all, picked])
  const pickedGroups = useMemo(() => {
    const m = new Map<string, Obj[]>()
    for (const it of pickedItems) { const k = str(it.supplier_name) || 'No default supplier'; if (!m.has(k)) m.set(k, []); m.get(k)!.push(it) }
    return [...m]
  }, [pickedItems])
  const createForPicked = () => { if (pickedGroups.length <= 1) nav(purchaseLink(pickedItems.map((i) => str(i.id)))); else setGroupSheet(true) }
  const togglePick = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['stock', bid, 'low-ops'] }) }

  const notify = async (it: Obj) => {
    const id = str(it.id)
    if (!id) return
    try {
      await api(bizPath(bid, `/stock/${id}/notify-owner`), { method: 'POST', query: { alert: 'reorder' } })
      setInformed((p) => new Set(p).add(id))
      toast.success(`Owner notified about ${str(it.name) || 'Item'}`)
      refresh()
    } catch (e) { toast.error(e instanceof ApiError ? friendlyApiError(e) : 'Could not notify owner. Try again.') }
  }
  const update = (it: Obj, mode: 'physical' | 'system') => { setDetail(null); openUpdate({ item: it, mode, skipInitialRefresh: true }) }
  const receive = (it: Obj) => { const h = str(it.last_purchase_human_id); setDetail(null); nav(staff ? (h ? `/staff/receive/${h}` : '/staff/deliveries') : '/purchase') }

  return (
    <div data-testid="low-stock-page">
      <PageHeader title="Low stock" />
      <div className="mb-2 flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" />
          <input aria-label="Search low stock" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search item, subcategory, supplier…" className="min-h-12 w-full rounded-lg border border-border bg-card pr-3 pl-10 text-base" />
        </div>
        {subs.length > 1 && (
          <select aria-label="Subcategory" value={sub} onChange={(e) => setSub(e.target.value)} className="min-h-12 max-w-40 rounded-lg border border-border bg-card px-2">
            <option value="">All subcategories</option>
            {subs.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        )}
      </div>
      <p className="mb-2 text-body">{counts.allLow} need attention · Period follows Home</p>
      <div className="mb-3 flex flex-wrap gap-1.5" role="tablist">
        {LOW_TABS.map(([t, l]) => <Chip key={t} selected={tab === t} onClick={() => setTab(t)}>{l} ({counts[t]})</Chip>)}
      </div>
      {q.isLoading ? <SkeletonList rows={8} />
        : q.isError ? <ErrorState message="Could not load low stock. Check your connection, then retry." onRetry={refresh} />
        : groups.length === 0 ? <EmptyState art="ok" title="Nothing here" message={search || sub ? 'Clear the search or filter to see more items.' : 'No items in this view right now.'} />
        : groups.map(([cat, items]) => {
          const expanded = !open.has(cat) // default expanded; set holds collapsed
          return (
            <Card key={cat} className="mb-1.5 overflow-hidden p-0" data-testid="low-category">
              <button type="button" aria-expanded={expanded} onClick={() => setOpen((p) => { const n = new Set(p); if (n.has(cat)) n.delete(cat); else n.add(cat); return n })} className="flex min-h-12 w-full items-center justify-between px-3 font-extrabold">
                <span>{cat} <span className="font-semibold text-body">({items.length})</span></span>{expanded ? <ChevronUp className="size-5" /> : <ChevronDown className="size-5" />}
              </button>
              {expanded && items.map((it, i) => {
                const id = str(it.id), unit = str(it.stock_unit) || str(it.unit) || 'bag'
                const stock = num(it.current_stock)
                const out = stock <= 0 || String(it.stock_status ?? '').toLowerCase() === 'out'
                const pd = lowItemPendingDelivery(it)
                const label = out ? 'OUT' : pd ? 'DELIVERY' : 'LOW'
                const tone = out ? 'text-error' : 'text-warning'
                return (
                  <div key={id || i} className="flex items-center gap-2 border-t border-border px-2 py-2" data-testid="low-row">
                    {!staff && <input type="checkbox" aria-label={`Select ${str(it.name)}`} className="size-5 shrink-0 accent-primary" checked={picked.has(id)} onChange={() => togglePick(id)} />}
                    <button type="button" onClick={() => setDetail(it)} className="min-w-0 flex-1 text-left">
                      <span className="block font-semibold">{str(it.name) || 'Item'}</span>
                      <span className="flex items-center gap-1.5 text-body">{formatStockQtyForUnit(unit, stock)} {unit}<span className={clsx('rounded px-1.5 font-extrabold', tone)}>{label}</span></span>
                      {str(it.subcategory_name) && <span className="block text-body">{str(it.subcategory_name)}</span>}
                    </button>
                    <Button small onClick={() => update(it, 'physical')}>+ Stock</Button>
                    {staff ? <Button small variant="secondary" disabled={informed.has(id)} onClick={() => void notify(it)}>{informed.has(id) ? 'Sent' : 'Inform'}</Button>
                      : <Button small variant="secondary" onClick={() => nav(orderLink(it))}>Order</Button>}
                  </div>
                )
              })}
            </Card>
          )
        })}

      <Sheet open={!!detail} onClose={() => setDetail(null)} title={detail ? str(detail.name) || 'Item' : ''}>
        {detail && (
          <div className="flex flex-col gap-2" data-testid="low-detail">
            <p className="font-bold text-primary">System stock · {formatStockQtyForUnit(str(detail.stock_unit) || str(detail.unit) || 'bag', num(detail.current_stock))}</p>
            <p className="text-body">Reorder level · {formatStockQtyNumber(num(detail.reorder_level))}</p>
            {str(detail.supplier_name) && <p className="text-body">Supplier: {str(detail.supplier_name)}</p>}
            <Button onClick={() => update(detail, 'physical')}>Update physical stock</Button>
            {!staff && <Button variant="secondary" onClick={() => update(detail, 'system')}>Update system stock</Button>}
            {!staff && <Button variant="secondary" onClick={() => nav(orderLink(detail))}>Create purchase</Button>}
            {staff && <Button variant="secondary" disabled={informed.has(str(detail.id))} onClick={() => void notify(detail)}>{informed.has(str(detail.id)) ? 'Owner informed' : 'Inform owner'}</Button>}
            <div className="flex flex-wrap gap-2">
              <Button small variant="ghost" onClick={() => { setReorder(detail); setDetail(null) }}>Set reorder level</Button>
              {lowItemPendingDelivery(detail) && <Button small variant="ghost" onClick={() => receive(detail)}>Receive delivery</Button>}
              <Button small variant="ghost" onClick={() => nav(`/catalog/item/${str(detail.id)}`)}>Item profile</Button>
            </div>
          </div>
        )}
      </Sheet>
      {reorder && <ReorderSheet open bid={bid} itemId={str(reorder.id)} current={num(reorder.reorder_level)} onClose={() => setReorder(null)} onSaved={() => { setReorder(null); refresh() }} />}
      <StockUpdateSheet req={updateReq} onClose={() => { closeUpdate(); refresh() }} />
      {!staff && picked.size > 0 && (
        <div className="sticky bottom-2 z-10 mt-3 flex items-center gap-2 rounded-xl border border-border bg-card p-2 shadow-lg" data-testid="low-select-bar">
          <span className="flex-1 font-extrabold">{picked.size} selected</span>
          <Button small variant="ghost" onClick={() => setPicked(new Set())}>Clear</Button>
          <Button small onClick={createForPicked}>Create purchase ({picked.size})</Button>
        </div>
      )}
      <Sheet open={groupSheet} onClose={() => setGroupSheet(false)} title="Different suppliers">
        <p className="mb-2 text-body">One purchase per supplier. Pick which to create now.</p>
        <div className="flex flex-col gap-2">{pickedGroups.map(([sup, its]) => <Button key={sup} variant="secondary" onClick={() => nav(purchaseLink(its.map((i) => str(i.id))))}>{sup} · {its.length} item{its.length > 1 ? 's' : ''}</Button>)}</div>
      </Sheet>
      <QuickPurchaseHost />
    </div>
  )
}
