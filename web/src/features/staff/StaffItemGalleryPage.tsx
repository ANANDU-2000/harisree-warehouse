/** Port of staff_item_gallery_page.dart (/staff/items): category > subcategory grouped stock rows with filters. */
import { QuickPurchaseHost } from '@/features/stock/QuickPurchase'
import { useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { ChevronDown, ChevronUp, Plus } from '@/ui/icons'
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { StockUpdateSheet } from '@/features/stock/StockUpdateSheet'
import { formatStockQtyNumber } from '@/features/stock/stockList'
import { useStockUpdateUi } from '@/features/stock/stockUpdate'
import { Button, Chip, EmptyState, ErrorState, PageHeader, SearchField, SkeletonList } from '@/ui'

type Obj = Record<string, unknown>
export type GalleryFilter = 'all' | 'missingCode' | 'missingBarcode' | 'lowStock' | 'openingMissing'
const FILTERS: [GalleryFilter, string][] = [['all', 'All'], ['missingCode', 'No item code'], ['missingBarcode', 'No barcode'], ['lowStock', 'Low / out'], ['openingMissing', 'Opening']]
const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }

export function galleryFilterFromQuery(raw: string | null): GalleryFilter {
  switch (raw?.trim().toLowerCase()) {
    case 'missing_code': case 'code': return 'missingCode'
    case 'missing_barcode': case 'barcode': return 'missingBarcode'
    case 'low': case 'low_stock': return 'lowStock'
    case 'opening': case 'opening_stock': return 'openingMissing'
    default: return 'all'
  }
}
export function itemLowOrOut(it: Obj): boolean {
  const stock = num(it.current_stock), reorder = num(it.reorder_level)
  const st = String(it.stock_status ?? '').toLowerCase()
  return stock <= 0 || st === 'out' || st === 'low' || st === 'critical' || (reorder > 0 && stock <= reorder)
}
export function matchesGalleryFilter(it: Obj, f: GalleryFilter): boolean {
  switch (f) {
    case 'all': return true
    case 'missingCode': return s(it.item_code) === ''
    case 'missingBarcode': return it.missing_barcode === true
    case 'lowStock': return itemLowOrOut(it)
    case 'openingMissing': return it.opening_stock_set === false || it.needs_opening_stock === true
  }
}
export function groupGalleryItems(items: Obj[]): Map<string, Map<string, Obj[]>> {
  const out = new Map<string, Map<string, Obj[]>>()
  for (const it of items) {
    const cat = s(it.category_name) || 'Uncategorized'
    const sub = s(it.subcategory_name) || s(it.type_name) || '—'
    if (!out.has(cat)) out.set(cat, new Map())
    const m = out.get(cat)!
    if (!m.has(sub)) m.set(sub, [])
    m.get(sub)!.push(it)
  }
  for (const m of out.values()) for (const l of m.values()) l.sort((a, b) => s(a.name).toLowerCase().localeCompare(s(b.name).toLowerCase()))
  return out
}
const matchesSearch = (it: Obj, q: string) => !q || [it.name, it.item_code, it.category_name, it.subcategory_name, it.type_name].filter((x): x is string => typeof x === 'string').join(' ').toLowerCase().includes(q)

export default function StaffItemGalleryPage() {
  const bid = useBusinessId()
  const nav = useNavigate()
  const [sp] = useSearchParams()
  const [filter, setFilter] = useState<GalleryFilter>(galleryFilterFromQuery(sp.get('filter')))
  const [text, setText] = useState('')
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [subTab, setSubTab] = useState<Record<string, string | null>>({})
  const updateReq = useStockUpdateUi((st) => st.req)
  const openUpdate = useStockUpdateUi((st) => st.open)
  const closeUpdate = useStockUpdateUi((st) => st.close)

  const q = useQuery({
    queryKey: ['staff', bid, 'gallery'], enabled: !!bid, staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const rows: Obj[] = []
      for (let page = 1; page <= 40; page++) {
        const r = await api<{ total?: number; items?: Obj[] }>(bizPath(bid, '/stock/list'), { signal, query: { page, per_page: 500, status: 'all', sort: 'name' } })
        const items = r.items ?? []
        if (!items.length) break
        rows.push(...items)
        if (page * 500 >= num(r.total)) break
      }
      return rows
    },
  })
  const needle = text.trim().toLowerCase()
  const filtered = useMemo(() => (q.data ?? []).filter((it) => matchesGalleryFilter(it, filter) && matchesSearch(it, needle)), [q.data, filter, needle])
  const grouped = useMemo(() => groupGalleryItems(filtered), [filtered])
  const cats = [...grouped.keys()].sort()
  const active = filter !== 'all' || needle !== ''
  const toggle = (c: string) => setOpen((p) => { const n = new Set(p); if (n.has(c)) n.delete(c); else n.add(c); return n })

  return (
    <div data-testid="staff-gallery-page" className="mx-auto max-w-4xl">
      <PageHeader title="Item gallery" />
      {q.isLoading ? <SkeletonList rows={8} />
        : q.isError ? <ErrorState message="Could not load items. Check your connection, then retry." onRetry={() => void q.refetch()} />
        : (
          <>
            <div className="mb-3 flex items-center gap-2">
              <SearchField label="Search items" value={text} onChange={setText} placeholder="Name, code, category…" />
              <Button className="h-12 !min-h-12 shrink-0 px-3 tablet:px-4" icon={<Plus className="size-5" />} onClick={() => void nav('/catalog/item/create')}><span className="max-tablet:sr-only">Add item</span></Button>
            </div>
            <div className="chip-row mb-3">{FILTERS.map(([k, l]) => <Chip key={k} selected={filter === k} onClick={() => setFilter(k)}>{l}</Chip>)}</div>
            <p className="mb-2 px-1 text-sm text-muted" data-testid="gallery-count">{filtered.length} items · {cats.length} categories</p>
            {filtered.length === 0 ? (
              <EmptyState title={active ? 'No items match' : 'No items yet'} message={active ? 'Clear the search or filter chips to see more items.' : 'Scan a barcode or open stock to start working items.'}
                action={<Button onClick={() => (active ? (setFilter('all'), setText('')) : nav('/staff/scan'))}>{active ? 'Clear filters' : 'Scan barcode'}</Button>} />
            ) : <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">{cats.map((cat) => {
              const subMap = grouped.get(cat)!
              const subs = [...subMap.keys()].sort()
              const expanded = open.has(cat)
              const sel = subTab[cat] ?? null
              return (
                <div key={cat} data-testid="gallery-category">
                  <button type="button" onClick={() => toggle(cat)} aria-expanded={expanded} className="flex min-h-14 w-full items-center gap-2 px-4 text-left text-[15px] font-semibold text-text hover:bg-surface2">
                    <span className="min-w-0 flex-1 truncate">{cat}</span><span className="text-sm font-normal text-muted">{[...subMap.values()].reduce((a, l) => a + l.length, 0)}</span>{expanded ? <ChevronUp className="size-5" /> : <ChevronDown className="size-5" />}
                  </button>
                  {expanded && (
                    <div>
                      {subs.length > 1 && (
                        <div className="flex flex-wrap gap-1.5 px-4 pb-2">
                          <Chip selected={sel === null} onClick={() => setSubTab((p) => ({ ...p, [cat]: null }))}>All</Chip>
                          {subs.map((sb) => <Chip key={sb} selected={sel === sb} onClick={() => setSubTab((p) => ({ ...p, [cat]: sb }))}>{sb}</Chip>)}
                        </div>
                      )}
                      {[...subMap].filter(([sb]) => sel === null || sel === sb).flatMap(([sb, list]) => list.map((it) => {
                        const id = s(it.id)
                        const sub = s(it.subcategory_name) || s(it.type_name)
                        const unit = s(it.stock_unit) || s(it.default_unit) || 'bag'
                        const code = s(it.item_code)
                        const low = itemLowOrOut(it)
                        const hideSub = sel !== null || sb === '—'
                        return (
                          <div key={id || String(it.name)} className="flex items-center border-t border-border bg-bg" data-testid="gallery-item">
                            <button type="button" disabled={!id} onClick={() => nav(`/catalog/item/${id}`)} className="min-w-0 flex-1 px-4 py-2 text-left">
                              <span className="block truncate font-semibold">{s(it.name) || 'Item'}</span>
                              {!hideSub && sub && <span className="block text-body">{sub}</span>}
                              <span className={clsx('block', low ? 'font-bold text-error' : 'text-body')}>Stock: {formatStockQtyNumber(num(it.current_stock))} {unit}{code ? ` · ${code}` : ' · No code'}{it.missing_barcode === true ? ' · No barcode' : ''}</span>
                            </button>
                            <Button small variant="ghost" disabled={!id} onClick={() => openUpdate({ item: it, mode: 'physical' })}>Update stock</Button>
                          </div>
                        )
                      }))}
                    </div>
                  )}
                </div>
              )
            })}</div>}
          </>
        )}
      <StockUpdateSheet req={updateReq} onClose={closeUpdate} />
      <QuickPurchaseHost />
    </div>
  )
}
