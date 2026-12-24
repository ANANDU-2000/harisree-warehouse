/** Port of opening_stock_setup_page.dart (/stock/opening-setup): filters, per-item opening sheet, bulk set. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Chip, EmptyState, ErrorState, Input, ListCard, PageHeader, RowText, SearchField, Sheet, SkeletonList, Textarea, toast } from '@/ui'
import { setOpeningStock } from './stockUpdate'
import { OpeningStockSheet } from './OpeningStockSheet'
import { formatStockQtyForUnit } from './stockList'

type Obj = Record<string, unknown>
const s = (v: unknown) => (v == null ? '' : String(v))
const FILTERS = [['all', 'All'], ['pending', 'Pending'], ['completed', 'Completed'], ['low', 'Low stock'], ['barcode', 'Missing barcode'], ['code', 'Missing item code']] as const
export function setupQuery(filter: string, q: string, page: number) {
  return { page, per_page: 50, ...(q.trim() ? { q: q.trim() } : {}), ...(filter === 'pending' || filter === 'completed' ? { status: filter } : {}), ...(filter === 'low' ? { stock_status: 'low' } : {}), ...(filter === 'barcode' ? { missing_barcode: 'true' } : {}), ...(filter === 'code' ? { missing_item_code: 'true' } : {}) }
}
/** Same-unit rule for bulk set; returns an error text or null. */
export function bulkSelectionError(items: Obj[]): string | null {
  if (!items.length) return 'Select items first'
  const units = new Set(items.map((i) => s(i.unit).toLowerCase()))
  return units.size > 1 ? 'Select items with the same unit type' : null
}
export function bulkReasonNeeded(items: Obj[], qty: number): boolean {
  return items.some((i) => i.opening_stock_locked === true && (i.opening_stock_qty == null || Math.abs(qty - Number(i.opening_stock_qty)) > 0.001))
}

function BulkSheet({ items, onClose, onDone }: { items: Obj[]; onClose: () => void; onDone: () => void }) {
  const bid = useBusinessId()
  const [qty, setQty] = useState('')
  const [notes, setNotes] = useState('')
  const [reason, setReason] = useState('')
  const [qErr, setQErr] = useState<string | null>(null)
  const [rErr, setRErr] = useState<string | null>(null)
  const run = useMutation({
    mutationFn: async () => {
      const v = Number(qty.replace(/,/g, ''))
      for (const it of items) {
        const locked = it.opening_stock_locked === true
        const needs = locked && (it.opening_stock_qty == null || Math.abs(v - Number(it.opening_stock_qty)) > 0.001)
        await setOpeningStock(bid, s(it.id), { qty: v, override: locked, reason: needs ? reason : null, notes: notes || null, idempotency_key: `bulk-opening:${bid}:${s(it.id)}:${Date.now()}` })
      }
    },
    onSuccess: () => { toast.success('Opening stock set'); onDone() },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  const apply = () => {
    const v = Number(qty.replace(/,/g, ''))
    if (!qty.trim() || !Number.isFinite(v) || v < 0) { setQErr('Enter a valid opening stock quantity'); setRErr(null); return }
    if (bulkReasonNeeded(items, v) && !reason.trim()) { setQErr(null); setRErr('Reason is required for locked edits'); return }
    setQErr(null); setRErr(null); run.mutate()
  }
  return (
    <Sheet open onClose={onClose} title="Bulk set opening stock">
      <div className="space-y-3"><p className="text-body">{items.length} items selected</p>
        <Input label="Opening quantity" value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" error={qErr ?? undefined} />
        <Textarea label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <Input label="Reason (required if locked value changes)" value={reason} onChange={(e) => setReason(e.target.value)} error={rErr ?? undefined} />
        <Button block loading={run.isPending} onClick={apply}>Apply to selected</Button></div>
    </Sheet>
  )
}

export default function OpeningSetupPage() {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const [filter, setFilter] = useState('pending')
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [sel, setSel] = useState<string[]>([])
  const [one, setOne] = useState<Obj | null>(null)
  const [bulk, setBulk] = useState(false)
  useEffect(() => { const t = setTimeout(() => { setQ(text); setPage(1) }, 250); return () => clearTimeout(t) }, [text])
  const res = useQuery({ queryKey: ['stock', bid, 'opening-setup', filter, q, page], enabled: !!bid, queryFn: ({ signal }) => api<Obj>(bizPath(bid, '/stock/opening/setup'), { signal, query: setupQuery(filter, q, page) }) })
  const items = (res.data?.items as Obj[]) ?? []
  const summary = (res.data?.summary ?? {}) as Obj
  const total = Number(res.data?.total ?? 0)
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['stock', bid] }); setSel([]) }
  const picked = items.filter((i) => sel.includes(s(i.id)))
  const openBulk = () => { const e = bulkSelectionError(picked); if (e) toast.error(e); else setBulk(true) }
  return (
    <div data-testid="opening-setup-page" className="mx-auto max-w-4xl">
      <PageHeader title="Opening stock setup" />
      {Number(summary.total_count ?? 0) > 0 && (
        <div className="mb-3">
          <p className="mb-1.5 flex justify-between text-sm font-semibold text-text"><span>{Number(summary.completed_count ?? 0)} of {Number(summary.total_count ?? 0)} set</span><span className="text-muted">{Number(summary.pending_count ?? 0)} pending</span></p>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface2"><div className="h-full rounded-full bg-primary" style={{ width: `${(Number(summary.completed_count ?? 0) / Number(summary.total_count)) * 100}%` }} /></div>
        </div>)}
      <SearchField className="mb-3" label="Search opening items" value={text} onChange={setText} placeholder="Search items" />
      <div className="mb-3 chip-row">{FILTERS.map(([k, l]) => <Chip key={k} selected={filter === k} onClick={() => { setFilter(k); setPage(1) }}>{l}</Chip>)}</div>
      {sel.length > 0 && <div className="mb-3 flex items-center gap-1 rounded-xl bg-primary-soft py-1 pr-1 pl-4"><b className="flex-1 text-sm">{sel.length} selected</b><Button small variant="ghost" className="px-3" onClick={() => setSel([])}>Cancel</Button><Button small className="px-3.5" onClick={openBulk}>Set opening qty</Button></div>}
      {res.isLoading ? <SkeletonList rows={6} /> : res.isError ? <ErrorState message="Could not load opening stock" onRetry={() => void res.refetch()} />
        : items.length === 0 ? <EmptyState title={q.trim() || filter !== 'all' ? 'No items match filters' : 'No opening stock items'} message={q.trim() || filter !== 'all' ? 'Clear search or filters to see more items.' : 'Items needing opening stock will show here.'} action={<Button onClick={() => { if (q.trim() || filter !== 'all') { setText(''); setFilter('all') } else void res.refetch() }}>{q.trim() || filter !== 'all' ? 'Clear filters' : 'Refresh'}</Button>} />
        : <>
          <ListCard data-testid="opening-list">{items.map((it) => {
            const id = s(it.id); const unit = s(it.unit)
            return (
              <li key={id} data-testid="opening-row" className="flex min-h-16 items-center gap-1 py-1.5 pr-2">
                <label className="grid size-12 shrink-0 place-items-center"><input type="checkbox" className="size-5" aria-label={`Select ${s(it.name)}`} checked={sel.includes(id)} onChange={() => setSel((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))} /></label>
                <Link to={`/catalog/item/${id}`} className="flex min-h-11 min-w-0 flex-1 items-center"><RowText wrap title={s(it.name)} sub={`${it.opening_stock_qty == null ? 'Opening not set' : `Opening ${formatStockQtyForUnit(unit, Number(it.opening_stock_qty))} ${unit}`}${it.opening_stock_locked === true ? ' · locked' : ''}`} /></Link>
                <Button small variant="secondary" className="shrink-0 px-3.5" aria-label={`Set opening for ${s(it.name)}`} onClick={() => setOne({ ...it, id })}>{it.opening_stock_qty == null ? 'Set' : 'Change'}</Button>
              </li>)
          })}</ListCard>
          <div className="mt-3 flex items-center justify-between"><Button small variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button><span className="text-body">Page {page} · {total} items</span><Button small variant="secondary" disabled={page * 50 >= total} onClick={() => setPage((p) => p + 1)}>Next</Button></div></>}
      <OpeningStockSheet item={one} onClose={() => setOne(null)} onSaved={refresh} />
      {bulk && <BulkSheet items={picked} onClose={() => setBulk(false)} onDone={() => { setBulk(false); refresh() }} />}
    </div>
  )
}
