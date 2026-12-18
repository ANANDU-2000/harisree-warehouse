/** Port of item_history_page.dart (route /catalog/item/:itemId/purchase-history): purchase lines of one catalog item. */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ChevronDown, RefreshCw, Search, Trash2, Pencil } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { deleteTradePurchase } from '@/features/purchase/api'
import { formatLineQtyWeight, formatPackagedQty } from '@/features/purchase/domain/packDisplay'
import { invalidatePurchases } from '@/features/purchase/queries'
import { Button, confirm, EmptyState, Sheet, SkeletonList, toast } from '@/ui'
import {
  fetchLedgerChunk, filteredRows, LEDGER_SEARCH_DEBOUNCE_MS, LEDGER_TRADE_VISIBLE_STEP, type LedgerLineRow,
} from './ledger'

const kgFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: n % 1 === 0 ? 0 : 2 }).format(n)
const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

function qtySummary(r: LedgerLineRow): string {
  const raw = r.unit.trim().toLowerCase()
  const u = raw === 'sack' ? 'bag' : raw
  if (u === 'bag') return formatPackagedQty('bag', r.qty, r.kg)
  if (u === 'box') return formatPackagedQty('box', r.qty)
  if (u === 'tin') return formatPackagedQty('tin', r.qty)
  return formatLineQtyWeight(r.qty, r.unit, null, r.kg > 1e-9 ? r.kg : null)
}

interface LedgerState { rows: LedgerLineRow[]; nextOffset: number; exhausted: boolean; loadingInitial: boolean; loadingMore: boolean; error: string | null }
const INITIAL: LedgerState = { rows: [], nextOffset: 0, exhausted: false, loadingInitial: true, loadingMore: false, error: null }
const errText = (e: unknown) => (e instanceof ApiError ? (typeof e.detail === 'string' ? e.detail : 'Could not load') : 'Could not load')

export default function ItemHistoryPage() {
  const { itemId = '' } = useParams()
  const bid = useBusinessId()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [st, setSt] = useState<LedgerState>(INITIAL)
  const [typing, setTyping] = useState('')
  const [search, setSearch] = useState('')
  const [cap, setCap] = useState(LEDGER_TRADE_VISIBLE_STEP)
  const [actionRow, setActionRow] = useState<LedgerLineRow | null>(null)
  const stRef = useRef(st); stRef.current = st
  const gen = useRef(0)

  const item = useQuery({ queryKey: ['catalog-item', bid, itemId], enabled: !!bid && !!itemId, queryFn: ({ signal }) => api<Record<string, unknown>>(bizPath(bid, `/catalog-items/${itemId}`), { signal }) })

  const load = useCallback(async (reset: boolean) => {
    if (!bid || !itemId) return
    const g = ++gen.current
    const cur = reset ? INITIAL : stRef.current
    if (!reset && (cur.exhausted || cur.loadingMore || cur.loadingInitial)) return
    setSt(reset ? { ...INITIAL } : { ...cur, loadingMore: true, error: null })
    try {
      const r = await fetchLedgerChunk(bid, itemId, reset ? 0 : cur.nextOffset, reset ? [] : cur.rows)
      if (g !== gen.current) return
      setSt({ rows: r.rows, nextOffset: r.nextOffset, exhausted: r.exhausted, loadingInitial: false, loadingMore: false, error: null })
      setCap((c) => { const fc = filteredRows(r.rows, search).length; return reset ? Math.min(LEDGER_TRADE_VISIBLE_STEP, fc) : fc === 0 ? 0 : Math.min(fc, c + LEDGER_TRADE_VISIBLE_STEP) })
    } catch (e) {
      if (g !== gen.current) return
      setSt((s) => ({ ...s, loadingInitial: false, loadingMore: false, error: errText(e) }))
    }
  }, [bid, itemId, search])
  const loadRef = useRef(load); loadRef.current = load
  useEffect(() => { void loadRef.current(true) }, [bid, itemId])

  // 300 ms debounce (ledgerSearchDebounce)
  useEffect(() => {
    const t = setTimeout(() => {
      const eff = typing.trim()
      setSearch(eff)
      const fc = filteredRows(stRef.current.rows, eff).length
      setCap(fc === 0 ? 0 : Math.min(LEDGER_TRADE_VISIBLE_STEP, fc))
    }, LEDGER_SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [typing])

  const filtered = filteredRows(st.rows, search)
  const visible = filtered.slice(0, Math.max(0, Math.min(cap, filtered.length)))
  const canRevealMore = cap < filtered.length
  const showLoadMore = !st.loadingInitial && (canRevealMore || !st.exhausted)
  const loadMore = () => {
    if (filtered.length > cap) setCap(Math.min(filtered.length, cap + LEDGER_TRADE_VISIBLE_STEP))
    else void load(false)
  }

  const del = async (r: LedgerLineRow) => {
    setActionRow(null)
    const ok = await confirm({ title: 'Delete purchase?', message: `Remove bill ${r.humanId ?? r.purchaseId}?`, confirmLabel: 'Delete', danger: true })
    if (!ok) return
    try {
      await deleteTradePurchase(bid, r.purchaseId)
      void invalidatePurchases(qc, bid)
      void qc.invalidateQueries({ queryKey: ['stock', bid] })
      toast.success('Deleted')
      void load(true)
    } catch (e) { toast.error(e instanceof ApiError && typeof e.detail === 'string' ? e.detail : 'Could not delete') }
  }

  const name = String(item.data?.name ?? '').trim()
  return (
    <div className="mx-auto w-full max-w-3xl" data-testid="item-history">
      <header className="flex items-center gap-2 pb-3">
        <button type="button" aria-label="Back" className="grid size-10 place-items-center rounded-full hover:bg-surface2" onClick={() => void navigate(-1)}><ArrowLeft className="size-5" /></button>
        <h1 className="flex-1 truncate text-[1.375rem] font-bold text-text">Item history</h1>
        <button type="button" aria-label="Refresh" disabled={st.loadingInitial} className="grid size-10 place-items-center rounded-full hover:bg-surface2 disabled:opacity-40" onClick={() => void load(true)}><RefreshCw className="size-5" /></button>
      </header>
      <div className="flex min-h-12 items-center gap-2 rounded-xl border border-border bg-card px-3">
        <Search className="size-5 text-muted" />
        <input aria-label="Search item history" placeholder="Search supplier, invoice (PUR-…), id…" value={typing} onChange={(e) => setTyping(e.target.value)} className="min-w-0 flex-1 bg-transparent text-base text-text placeholder:text-muted focus:outline-none" />
      </div>
      {name && <p data-testid="item-history-name" className="px-1 pt-3 text-base font-bold text-text">{name}</p>}
      {st.error && <p role="alert" className="px-1 pt-2 text-sm text-error">{st.error}</p>}
      {st.loadingInitial && st.rows.length === 0 ? <SkeletonList rows={6} /> : (
        <>
          {visible.length === 0 ? (
            <div data-testid="item-history-empty"><EmptyState title={search ? 'No matching purchases' : 'No purchases yet'} message={search ? 'Try a different search.' : 'Purchases of this item will appear here.'} action={search ? <Button variant="secondary" onClick={() => setTyping('')}>Clear search</Button> : undefined} /></div>
          ) : (
            <ul className="mt-3 flex flex-col gap-2" data-testid="item-history-list">
              {visible.map((r) => (
                <li key={r.stableKey}>
                  <button type="button" data-testid="item-history-row" className="flex w-full items-start gap-3 rounded-2xl border border-border bg-card p-3 text-left hover:bg-surface2"
                    onClick={() => void navigate(`/purchase/detail/${r.purchaseId}`)}
                    onContextMenu={(e) => { e.preventDefault(); setActionRow(r) }}
                    onPointerDown={(e) => { const t = setTimeout(() => setActionRow(r), 500); const c = () => clearTimeout(t); e.currentTarget.addEventListener('pointerup', c, { once: true }); e.currentTarget.addEventListener('pointerleave', c, { once: true }) }}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-text">{r.supplierName || '—'}</span>
                      <span className="block text-sm text-body">{qtySummary(r)}</span>
                      <span className="block text-xs text-muted">{r.humanId ?? r.purchaseId} · {dateFmt.format(r.purchaseDate)}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-sm font-bold text-text">{inr(r.amountInr)}</span>
                      <span className="block text-xs text-muted">{inr(r.rateInr)}{r.purchaseRateDim.trim() ? `/${r.purchaseRateDim.trim()}` : `/${r.unit.trim() || 'unit'}`}</span>
                      {r.kg > 1e-9 && <span className="block text-xs text-muted">{kgFmt.format(r.kg)} kg</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {showLoadMore && (
            <div className="flex justify-center py-4">
              <Button variant="secondary" icon={<ChevronDown className="size-4" />} loading={st.loadingMore} disabled={st.loadingInitial || st.loadingMore} onClick={loadMore}>{st.loadingMore ? 'Loading…' : 'Load more'}</Button>
            </div>
          )}
        </>
      )}
      <Sheet open={!!actionRow} onClose={() => setActionRow(null)} title={actionRow?.humanId ?? 'Purchase'}>
        <div className="flex flex-col gap-1 pb-2">
          <button type="button" className="flex items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-surface2" onClick={() => { const r = actionRow; setActionRow(null); if (r) void navigate(`/purchase/edit/${r.purchaseId}`) }}><Pencil className="size-5" />Edit</button>
          <button type="button" className="flex items-center gap-3 rounded-xl px-3 py-3 text-left text-error hover:bg-surface2" onClick={() => actionRow && void del(actionRow)}><Trash2 className="size-5" />Delete</button>
        </div>
      </Sheet>
    </div>
  )
}
