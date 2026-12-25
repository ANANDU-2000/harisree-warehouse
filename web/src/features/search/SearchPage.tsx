/** Port of search_page.dart (/search owner, /staff/search staff): unified search with sections, recents and quick filters. */
import { useQuery } from '@tanstack/react-query'
import { Search, X } from '@/ui/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId, useIsStaff } from '@/auth/session'
import { ItemResult, PersonResult, TypeResult, type FoundItem, type FoundPerson, type FoundType } from './searchParts'
import { shortDate, unitWord } from '@/features/learning/learning'
import { Button, Chip, EmptyState, ErrorState, SkeletonList } from '@/ui'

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

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="mb-4"><h2 className="mb-1.5 font-extrabold">{title}</h2>{children}</section>

export default function SearchPage() {
  const bid = useBusinessId()
  const staff = useIsStaff()
  const nav = useNavigate()
  const loc = useLocation()
  const [text, setText] = useState(() => new URLSearchParams(loc.search).get('q') ?? '') // an item opened by its name
  const [q, setQ] = useState(text)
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
  const suppliers = arr(d, 'suppliers')
  const brokers = arr(d, 'brokers')
  const counts = { types: types.length, items: items.length, bills: bills.length, suppliers: suppliers.length, brokers: brokers.length }
  const hasAny = Object.values(counts).some((n) => n > 0)
  const clear = () => { setText(''); setQ('') }
  const apply = (r: string) => { setText(r); setQ(r) }
  // A word that found nothing, or only near spellings, and then an item is opened: the app learns that this word means that item.
  const missed = useRef('')
  useEffect(() => { if (res.isSuccess && q && !items.length && !bills.length) missed.current = q }, [res.isSuccess, q, items.length, bills.length])
  const learn = (itemId: string) => {
    const word = d?.fuzzy_catalog_used === true ? q : missed.current
    missed.current = ''
    if (word && /\p{L}/u.test(word)) void api(bizPath(bid, '/learning/words'), { method: 'POST', body: { word, item_id: itemId } }).catch(() => undefined)
  }

  const filters: [string, string, string][] = staff
    ? [['Item gallery', '/staff/items', ''], ['Missing barcode', '/staff/items?filter=missing_barcode', ''], ['Missing item code', '/staff/items?filter=missing_code', ''], ['Opening stock', '/stock/opening-setup', ''], ['Low stock', '/staff/low-stock', ''], ['Scan barcode', '/staff/scan', '']]
    : [['Low stock', '/stock/low-stock', ''], ['Missing barcode', '/stock/missing-barcodes', ''], ['Recently updated', '/stock', ''], ['Recent scans', '/barcode/scan?return=search', '']]


  let body
  if (q.length < SEARCH_MIN_CHARS) {
    body = (
      <div data-testid="search-idle">
        {recents.length > 0 && (
          <>
            <div className="flex items-center"><h2 className="flex-1 text-lg font-extrabold">Recent</h2>
              <Button small variant="ghost" onClick={() => { localStorage.removeItem(recentKey(bid)); setRecents([]) }}>Clear</Button></div>
            <div className="mt-2 mb-5 chip-row" data-testid="search-recents">{recents.map((r) => <Chip key={r} onClick={() => apply(r)}>{r}</Chip>)}</div>
          </>
        )}
        <h2 className="mb-2.5 text-lg font-extrabold">Quick filters</h2>
        <div className="chip-row">{filters.map(([l, to]) => <Chip key={l} onClick={() => nav(to)}>{l}</Chip>)}</div>
        <p className="mt-5 text-center text-body">{staff ? 'Find an item, or who sells it. Tap a name to call.' : 'Find an item, a bill, or who sells it. Tap a name to call.'}</p>
      </div>
    )
  } else if (res.isLoading) body = <SkeletonList rows={6} />
  else if (res.isError) body = <ErrorState message="Search failed. Check your connection, then retry." onRetry={() => void res.refetch()} />
  else if (!hasAny) body = <EmptyState title="No matching results" message="Try another word. When you then open an item, the app remembers what you typed." action={<Button onClick={() => nav(staff ? '/staff/scan' : '/stock')}>{staff ? 'Scan barcode' : 'Open stock'}</Button>} />
  else {
    const all: [string, string, number][] = [['types', 'Kinds', counts.types], ['items', 'Items', counts.items], ['suppliers', 'Suppliers', counts.suppliers], ['brokers', 'Brokers', counts.brokers], ['bills', 'Bills', counts.bills]]
    const sections = all.filter(([, , n]) => n > 0)
    const GRID = 'grid grid-cols-[minmax(0,1fr)] gap-2.5'
    const some = sections.some(([k]) => k === section) ? section : 'all'
    const has = (k: string, n: number) => n > 0 && (some === 'all' || some === k)
    body = (
      <div data-testid="search-results">
        {sections.length > 1 && <div className="chip-row mb-3"><Chip selected={some === 'all'} onClick={() => setSection('all')}>All</Chip>{sections.map(([k, l, n]) => <Chip key={k} selected={some === k} onClick={() => setSection(k)}>{`${l} (${n})`}</Chip>)}</div>}
        {has('types', types.length) && <Section title="Kinds of item"><div className={GRID}>{(types as unknown as FoundType[]).map((t) => <TypeResult key={t.id} t={t} canEdit={!staff} />)}</div></Section>}
        {has('items', items.length) && <Section title="Items"><div className={GRID}>{(items as unknown as FoundItem[]).map((m) => <ItemResult key={m.id} m={m} canEdit={!staff} onOpen={() => learn(m.id)} />)}</div></Section>}
        {has('suppliers', suppliers.length) && <Section title="Suppliers"><div className={GRID}>{(suppliers as unknown as FoundPerson[]).map((p) => <PersonResult key={p.id} role="Supplier" p={p} canEdit={!staff} open={!staff} />)}</div></Section>}
        {has('brokers', brokers.length) && <Section title="Brokers"><div className={GRID}>{(brokers as unknown as FoundPerson[]).map((p) => <PersonResult key={p.id} role="Broker" p={p} canEdit={!staff} open={!staff} />)}</div></Section>}
        {has('bills', bills.length) && (
          <Section title="Recent bills"><div className={GRID}>{bills.map((p) => {
            const lines = Array.isArray(p.lines) ? (p.lines as Obj[]) : []
            const line = lines.find((l) => s(l.item_name).toLowerCase().includes(q.toLowerCase())) ?? lines[0]
            return (
              <Link key={s(p.id)} to={staff ? `/staff/purchase-history/${s(p.id)}` : `/purchase/detail/${s(p.id)}`} data-testid="search-bill" className="block rounded-2xl border border-border bg-card p-3.5">
                <b className="block text-base leading-5 font-bold">{s(p.supplier_name) || s(p.human_id)}</b>
                <span className="block pt-0.5 text-sm leading-5 text-muted">{[s(p.human_id), s(p.purchase_date) ? shortDate(s(p.purchase_date)) : '', !staff && p.total_amount != null ? inr.format(Number(p.total_amount)) : ''].filter(Boolean).join(' · ')}</span>
                {line && <span className="block text-sm leading-5 font-medium text-text">{s(line.item_name) || 'Item'}, {qtyText(line.qty)} {unitWord(Number(line.qty), s(line.unit))}</span>}
              </Link>)
          })}</div></Section>
        )}
      </div>
    )
  }
  return (
    <div data-testid="search-page" key={loc.pathname}>
      <h1 className="sr-only">Search</h1>
      <div className="relative mb-3">
        <Search className="absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" />
        <input ref={input} aria-label="Search" value={text} onChange={(e) => setText(e.target.value)} placeholder={staff ? 'Item, supplier or broker' : 'Item, supplier, broker or bill'} className="min-h-12 w-full rounded-lg border border-border bg-card pr-10 pl-10 text-base" />
        {text && <button aria-label="Clear search" onClick={clear} className="absolute top-1/2 right-2 -translate-y-1/2 p-2"><X className="size-4" /></button>}
      </div>
      {body}
    </div>
  )
}
