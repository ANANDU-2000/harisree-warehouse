/** Port of search_page.dart (/search owner, /staff/search staff): unified search with sections, recents and quick filters. */
import { useQuery } from '@tanstack/react-query'
import { Search, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId, useIsStaff } from '@/auth/session'
import { Button, Card, Chip, EmptyState, ErrorState, PageHeader, SkeletonList } from '@/ui'

type Obj = Record<string, unknown>
export const SEARCH_MIN_CHARS = 2
const s = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v))
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
const qtyText = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? (n === Math.round(n) ? String(Math.round(n)) : n.toFixed(2)) : '—' }
const arr = (d: Obj | undefined, k: string): Obj[] => (Array.isArray(d?.[k]) ? (d![k] as Obj[]).filter((x) => x && typeof x === 'object') : [])

export function catalogPrefixRank(it: Obj, q: string): number {
  const name = s(it.name).toLowerCase(), code = s(it.item_code).toLowerCase()
  if (name.startsWith(q) || code.startsWith(q)) return 0
  if (name.includes(q) || code.includes(q)) return 1
  return 2
}
export function sortCatalogByPrefix(items: Obj[], query: string): Obj[] {
  const q = query.trim().toLowerCase()
  if (!q) return items
  return [...items].sort((a, b) => catalogPrefixRank(a, q) - catalogPrefixRank(b, q) || s(a.name).toLowerCase().localeCompare(s(b.name).toLowerCase()))
}
export const purchaseVisibleInHints = (p: Obj) => !['deleted', 'cancelled', 'draft'].includes(s(p.status).toLowerCase())

const RECENT_MAX = 12
const recentKey = (bid: string) => `hx.recentSearch.${bid}`
const loadRecents = (bid: string): string[] => { try { const v = JSON.parse(localStorage.getItem(recentKey(bid)) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [] } catch { return [] } }
export function pushRecent(list: string[], term: string): string[] {
  const t = term.trim()
  if (t.length < 2 || t.length > 200) return list
  return [t, ...list.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, RECENT_MAX)
}

export default function SearchPage() {
  const bid = useBusinessId()
  const staff = useIsStaff()
  const nav = useNavigate()
  const loc = useLocation()
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [section, setSection] = useState('all')
  const [recents, setRecents] = useState<string[]>(() => loadRecents(bid))
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t) }, [text])
  useEffect(() => { setRecents(loadRecents(bid)) }, [bid])

  const enabled = !!bid && q.length >= SEARCH_MIN_CHARS
  const res = useQuery({ queryKey: ['search', bid, q.toLowerCase()], enabled, staleTime: 12_000, queryFn: ({ signal }) => api<Obj>(bizPath(bid, '/search'), { signal, query: { q } }) })
  useEffect(() => {
    if (res.isSuccess && q) setRecents((r) => { const n = pushRecent(r, q); localStorage.setItem(recentKey(bid), JSON.stringify(n)); return n })
  }, [res.isSuccess, q, bid])

  const d = res.data
  const items = useMemo(() => sortCatalogByPrefix(arr(d, 'catalog_items'), q), [d, q])
  const types = arr(d, 'catalog_subcategories')
  const bills = arr(d, 'recent_purchases').filter(purchaseVisibleInHints)
  const suppliers = staff ? [] : arr(d, 'suppliers')
  const brokers = staff ? [] : arr(d, 'brokers')
  const counts = { types: types.length, items: items.length, bills: bills.length, suppliers: suppliers.length, brokers: brokers.length, contacts: suppliers.length + brokers.length }
  const hasAny = Object.values(counts).some((n) => n > 0)
  const clear = () => { setText(''); setQ('') }
  const apply = (r: string) => { setText(r); setQ(r) }
  const show = (k: string) => section === 'all' || section === k

  const filters: [string, string, string][] = staff
    ? [['Item gallery', '/staff/items', ''], ['Missing barcode', '/staff/items?filter=missing_barcode', ''], ['Missing item code', '/staff/items?filter=missing_code', ''], ['Opening stock', '/stock/opening-setup', ''], ['Low stock', '/staff/low-stock', ''], ['Scan barcode', '/staff/scan', '']]
    : [['Low stock', '/stock/low-stock', ''], ['Missing barcode', '/stock/missing-barcodes', ''], ['Recently updated', '/stock', ''], ['Recent scans', '/barcode/scan?return=search', '']]

  const Section = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="mb-4"><h2 className="mb-1.5 font-extrabold">{title}</h2>{children}</section>
  const none = (t: string) => <p className="text-body">{t}</p>

  let body
  if (q.length < SEARCH_MIN_CHARS) {
    body = (
      <div data-testid="search-idle">
        {recents.length > 0 && (
          <>
            <div className="flex items-center"><h2 className="flex-1 text-lg font-extrabold">Recent</h2>
              <Button small variant="ghost" onClick={() => { localStorage.removeItem(recentKey(bid)); setRecents([]) }}>Clear</Button></div>
            <div className="mt-2 mb-5 flex flex-wrap gap-2.5" data-testid="search-recents">{recents.map((r) => <Chip key={r} onClick={() => apply(r)}>{r}</Chip>)}</div>
          </>
        )}
        <h2 className="mb-2.5 text-lg font-extrabold">Quick filters</h2>
        <div className="flex flex-wrap gap-2">{filters.map(([l, to]) => <Chip key={l} onClick={() => nav(to)}>{l}</Chip>)}</div>
        <p className="mt-5 text-center text-body">{staff ? 'Search items by name, item code, category, or subcategory. Use quick filters for missing labels and opening stock.' : 'Search catalog items (name, HSN, code, category, catalog type), recent purchase bills, suppliers, and brokers.'}</p>
      </div>
    )
  } else if (res.isLoading) body = <SkeletonList rows={6} />
  else if (res.isError) body = <ErrorState message="Search failed. Check your connection, then retry." onRetry={() => void res.refetch()} />
  else if (!hasAny) body = <EmptyState title="No matching results" message="Try another spelling, or check the item in stock." action={<Button onClick={() => nav(staff ? '/staff/scan' : '/stock')}>{staff ? 'Scan barcode' : 'Open stock'}</Button>} />
  else {
    const sections: [string, string][] = [['all', 'All'], ['types', `Types (${counts.types})`], ['items', `Items (${counts.items})`], ['bills', `Bills (${counts.bills})`],
      ...(staff ? [] : [['suppliers', `Suppliers (${counts.suppliers})`], ['brokers', `Brokers (${counts.brokers})`], ['contacts', `Contacts (${counts.contacts})`]] as [string, string][])]
    body = (
      <div data-testid="search-results">
        <div className="mb-3 flex flex-wrap gap-1.5">{sections.map(([k, l]) => <Chip key={k} selected={section === k} onClick={() => setSection(k)}>{l}</Chip>)}</div>
        {show('types') && types.length > 0 && (
          <Section title="Catalog types">{types.map((t, i) => (
            <Link key={i} to={s(t.id) && s(t.category_id) ? `/catalog/category/${s(t.category_id)}/type/${s(t.id)}` : '#'} className="block py-2" data-testid="search-type">
              <span className="block font-semibold">{s(t.name)}</span><span className="block text-body">{s(t.category_name) ? `Under ${s(t.category_name)}` : 'Catalog type'}</span></Link>))}</Section>
        )}
        {show('items') && (
          <Section title="Catalog items">{items.length === 0 ? none('No matching catalog items.') : items.map((m) => (
            <Link key={s(m.id)} to={`/catalog/item/${s(m.id)}`} data-testid="search-item" className="block py-2">
              <Card className="p-3">
                <span className="block font-extrabold">{s(m.name) || 'Item'}</span>
                <span className="block text-body">{[s(m.item_code), s(m.category_name), s(m.subcategory_name)].filter(Boolean).join(' · ')}</span>
                {m.last_line_qty != null && <span className="block text-body">Last {qtyText(m.last_line_qty)} {s(m.last_line_unit)}{!staff && m.last_purchase_price != null ? ` · ${inr.format(Number(m.last_purchase_price))}` : ''}</span>}
              </Card>
            </Link>))}</Section>
        )}
        {show('bills') && (
          <Section title="Recent purchase bills">{bills.length === 0 ? none('No matching purchase bills.') : bills.map((p) => {
            const lines = Array.isArray(p.lines) ? (p.lines as Obj[]) : []
            const line = lines.find((l) => s(l.item_name).toLowerCase().includes(q.toLowerCase())) ?? lines[0]
            return (
              <Link key={s(p.id)} to={staff ? `/staff/purchase-history/${s(p.id)}` : `/purchase/detail/${s(p.id)}`} data-testid="search-bill" className="block py-2">
                <Card className="p-3">
                  <span className="block font-extrabold">{s(p.human_id)} · {s(p.supplier_name)}</span>
                  <span className="block text-body">{s(p.purchase_date).slice(0, 10)}{!staff && p.total_amount != null ? ` · ${inr.format(Number(p.total_amount))}` : ''}</span>
                  {line && <span className="block text-body">{s(line.item_name) || 'Line'} · <b className="text-error">{qtyText(line.qty)}</b> {s(line.unit).toLowerCase()}</span>}
                </Card>
              </Link>)
          })}</Section>
        )}
        {!staff && (show('suppliers') || show('contacts')) && (
          <Section title="Suppliers">{suppliers.length === 0 ? none('No matching suppliers.') : suppliers.map((c) => <Link key={s(c.id)} to={`/supplier/${s(c.id)}`} className="block py-2 font-semibold" data-testid="search-supplier">{s(c.name)}<span className="block font-normal text-body">{s(c.phone)}</span></Link>)}</Section>
        )}
        {!staff && (section === 'all' ? brokers.length > 0 : section === 'brokers' || section === 'contacts') && (
          <Section title="Brokers">{brokers.length === 0 ? none('No matching brokers.') : brokers.map((c) => <Link key={s(c.id)} to={`/broker/${s(c.id)}`} className="block py-2 font-semibold" data-testid="search-broker">{s(c.name)}<span className="block font-normal text-body">{s(c.phone)}</span></Link>)}</Section>
        )}
      </div>
    )
  }
  return (
    <div data-testid="search-page" key={loc.pathname}>
      <PageHeader title="Search" />
      <div className="relative mb-3">
        <Search className="absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" />
        <input ref={input} aria-label="Search" value={text} onChange={(e) => setText(e.target.value)} placeholder={staff ? 'Item name, code, category…' : 'Item, type, bill, supplier, broker, HSN…'} className="min-h-12 w-full rounded-lg border border-border bg-card pr-10 pl-10 text-base" />
        {text && <button aria-label="Clear search" onClick={clear} className="absolute top-1/2 right-2 -translate-y-1/2 p-2"><X className="size-4" /></button>}
      </div>
      {body}
    </div>
  )
}
