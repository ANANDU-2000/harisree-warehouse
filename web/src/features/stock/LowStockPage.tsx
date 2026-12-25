/** Port of low_stock_dashboard_page.dart + low_stock_category_tree/compact_item_row/item_detail_sheet (/stock/low-stock, /staff/low-stock). */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronUp } from '@/ui/icons'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { api, ApiError, bizPath } from '@/api/client'
import { useBusinessId, useIsStaff } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, Chip, EmptyState, ErrorState, PageHeader, SearchField, Sheet, SkeletonList, toast } from '@/ui'
import { purchaseLink } from '@/features/purchase/links'
import { formatStockQtyForUnit, formatStockQtyNumber, inHandQty, suggestOrderQty } from './stockList'
import { useItemCard } from './stockUpdate'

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
  const stock = inHandQty(it), reorder = num(it.reorder_level)
  if (lowItemPendingDelivery(it)) return true
  return st === 'low' || st === 'critical' || st === 'out' || stock <= 0 || (reorder > 0 && stock <= reorder)
}
export function lowMatchesTab(it: Obj, tab: LowTab): boolean {
  const st = String(it.stock_status ?? '').toLowerCase()
  const stock = inHandQty(it)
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
  const [informed, setInformed] = useState<Set<string>>(new Set())
  const [picked, setPicked] = useState<Map<string, Obj>>(new Map()) // the rows too: a new search loads another list, and what was chosen must stay
  const [groupSheet, setGroupSheet] = useState(false)
  const openCard = useItemCard((s) => s.open)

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
  const pickedItems = useMemo(() => [...picked].map(([id, row]) => all.find((it) => str(it.id) === id) ?? row), [all, picked])
  const pickedGroups = useMemo(() => {
    const m = new Map<string, Obj[]>()
    for (const it of pickedItems) { const k = str(it.supplier_name) || 'No default supplier'; if (!m.has(k)) m.set(k, []); m.get(k)!.push(it) }
    return [...m]
  }, [pickedItems])
  const createForPicked = () => { if (pickedGroups.length <= 1) nav(purchaseLink(pickedItems.map((i) => str(i.id)))); else setGroupSheet(true) }
  const togglePick = (it: Obj) => setPicked((p) => { const n = new Map(p), id = str(it.id); if (!n.delete(id)) n.set(id, it); return n })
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

  return (
    <div data-testid="low-stock-page">
      <PageHeader title="Low stock" />
      <div className="mb-2 flex items-center gap-2">
        <SearchField label="Search low stock" value={search} onChange={setSearch} placeholder="Search" />
        {subs.length > 1 && (
          <span className="relative w-32 shrink-0"><select aria-label="Subcategory" value={sub} onChange={(e) => setSub(e.target.value)} className="min-h-12 w-full appearance-none truncate rounded-xl border border-border bg-card pr-8 pl-3">
            <option value="">All types</option>
            {subs.map((x) => <option key={x} value={x}>{x}</option>)}
          </select><ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted" /></span>
        )}
      </div>
      <p className="mb-2 text-body">{counts.allLow} need attention</p>
      <div className="chip-row mb-3" role="tablist">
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
                const stock = inHandQty(it)
                const out = stock <= 0 || String(it.stock_status ?? '').toLowerCase() === 'out'
                const pd = lowItemPendingDelivery(it)
                const label = out ? 'Out' : pd ? 'Coming' : 'Low'
                const tone = out ? 'text-error' : 'text-warning'
                return (
                  <div key={id || i} className="flex items-center gap-2 border-t border-border px-2 py-2" data-testid="low-row">
                    {!staff && <input type="checkbox" aria-label={`Select ${str(it.name)}`} className="size-5 shrink-0 accent-primary" checked={picked.has(id)} onChange={() => togglePick(it)} />}
                    <button type="button" onClick={() => openCard(it)} className="min-w-0 flex-1 text-left">
                      <span className="block font-semibold">{str(it.name) || 'Item'}</span>
                      <span className="block text-sm text-body"><b className={tone}>{label}</b> · {formatStockQtyForUnit(unit, stock)} {unit} left{num(it.reorder_level) > 0 ? `, reorder\u00a0at\u00a0${formatStockQtyNumber(num(it.reorder_level))}` : ''}</span>
                      {str(it.subcategory_name) && <span className="block text-sm text-muted">{str(it.subcategory_name)}</span>}
                    </button>
                    {staff ? <Button small variant="secondary" disabled={informed.has(id)} onClick={() => void notify(it)}>{informed.has(id) ? 'Sent' : 'Inform'}</Button>
                      : <Button small variant="secondary" onClick={() => nav(orderLink(it))}>Order</Button>}
                  </div>
                )
              })}
            </Card>
          )
        })}

      {!staff && picked.size > 0 && (
        <div className="sticky bottom-2 z-10 mt-3 flex items-center gap-2 rounded-xl border border-border bg-card p-2 shadow-lg" data-testid="low-select-bar">
          <span className="flex-1 font-extrabold">{picked.size} selected</span>
          <Button small variant="ghost" onClick={() => setPicked(new Map())}>Clear</Button>
          <Button small onClick={createForPicked}>Create purchase ({picked.size})</Button>
        </div>
      )}
      <Sheet open={groupSheet} onClose={() => setGroupSheet(false)} title="Different suppliers">
        <p className="mb-2 text-body">One purchase per supplier. Pick which to create now.</p>
        <div className="flex flex-col gap-2">{pickedGroups.map(([sup, its]) => <Button key={sup} variant="secondary" onClick={() => nav(purchaseLink(its.map((i) => str(i.id))))}>{sup} · {its.length} item{its.length > 1 ? 's' : ''}</Button>)}</div>
      </Sheet>
    </div>
  )
}
