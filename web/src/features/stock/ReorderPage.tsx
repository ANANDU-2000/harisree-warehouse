/** Port of reorder_list_page.dart (/stock/reorder). */
import { purchaseLink } from '@/features/purchase/links'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, Chip, EmptyState, ErrorState, formatDate, formatMoney, Input, PageHeader, SkeletonList, confirm, toast } from '@/ui'
import { formatStockQtyForUnit } from './stockList'

type Obj = Record<string, unknown>
const s = (v: unknown) => (v == null ? '' : String(v))
const STATUSES = ['pending', 'ordered', 'done'] as const
const LABEL = { pending: 'Pending', ordered: 'Ordered', done: 'Done' } as const
export const filterReorder = (rows: Obj[], q: string) => {
  const t = q.trim().toLowerCase()
  return t ? rows.filter((r) => [r.item_name, r.item_code, r.supplier_name].some((v) => s(v).toLowerCase().includes(t))) : rows
}
const qty = (unit: string, v: unknown) => { const n = Number(v); return v == null || !Number.isFinite(n) ? '—' : formatStockQtyForUnit(unit, n) }

export default function ReorderPage() {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const nav = useNavigate()
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('pending')
  const [q, setQ] = useState('')
  const list = useQuery({ queryKey: ['reorder', bid, status], enabled: !!bid, queryFn: ({ signal }) => api<Obj>(bizPath(bid, '/stock/reorder'), { signal, query: { status } }) })
  const pending = useQuery({ queryKey: ['reorder', bid, 'pending'], enabled: !!bid && status !== 'pending', queryFn: ({ signal }) => api<Obj>(bizPath(bid, '/stock/reorder'), { signal, query: { status: 'pending' } }) })
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['reorder', bid] }) }
  const patch = useMutation({ mutationFn: ({ id, st }: { id: string; st: string }) => api(bizPath(bid, `/stock/reorder/${id}`), { method: 'PATCH', body: { status: st } }), onSuccess: refresh, onError: (e) => toast.error(friendlyApiError(e)) })
  const del = useMutation({ mutationFn: (id: string) => api(bizPath(bid, `/stock/reorder/${id}`), { method: 'DELETE' }), onSuccess: refresh, onError: (e) => toast.error(friendlyApiError(e)) })
  const rows = useMemo(() => filterReorder(((list.data?.items as Obj[]) ?? []), q), [list.data, q])
  const pendingN = status === 'pending' ? ((list.data?.items as Obj[]) ?? []).length : ((pending.data?.items as Obj[]) ?? []).length
  const remove = async (r: Obj) => { if (await confirm({ title: 'Remove from list?', message: s(r.item_name), confirmLabel: 'Remove', danger: true })) del.mutate(s(r.id)) }
  return (
    <div data-testid="reorder-page">
      <PageHeader title={`Reorder list${pendingN ? ` (${pendingN})` : ''}`} />
      <div className="mb-2 flex gap-2" role="tablist">{STATUSES.map((st) => <Chip key={st} selected={status === st} onClick={() => setStatus(st)}>{LABEL[st]}</Chip>)}</div>
      <div className="mb-3"><Input label="Search reorder items" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search reorder items..." /></div>
      {list.isLoading ? <SkeletonList rows={5} /> : list.isError ? <ErrorState message="Could not load reorder list" onRetry={() => void list.refetch()} />
        : rows.length === 0 ? <EmptyState title={q.trim() ? 'No items match search' : status === 'pending' ? 'No pending reorders' : `No ${status} items`} message={q.trim() ? 'Try a different search term, or clear search.' : 'Add items from stock or item detail.'} action={<Button onClick={() => (q.trim() ? setQ('') : nav('/stock'))}>{q.trim() ? 'Clear search' : 'Open stock'}</Button>} />
        : <ul className="space-y-2" data-testid="reorder-list">{rows.map((r) => {
          const unit = s(r.unit)
          const id = s(r.id), itemId = s(r.item_id)
          return (
            <li key={id} data-testid="reorder-row"><Card className="space-y-1 p-3.5">
              <Link to={`/catalog/item/${itemId}`} className="block font-extrabold">{s(r.item_name) || '—'}</Link>
              <div className="text-body">Stock {qty(unit, r.current_stock)} · Reorder at {qty(unit, r.reorder_level)} {unit}</div>
              <div className="text-body">{[s(r.supplier_name), Number(r.last_purchase_rate) > 0 ? formatMoney(Number(r.last_purchase_rate)) : '', `by ${s(r.added_by_name) || '—'}`, formatDate(s(r.created_at))].filter(Boolean).join(' · ')}</div>
              <div className="flex flex-wrap gap-2 pt-1">
                {status === 'pending' && <><Button small variant="secondary" onClick={() => nav(purchaseLink([itemId]))}>Order</Button><Button small variant="secondary" onClick={() => patch.mutate({ id, st: 'ordered' })}>Ordered</Button></>}
                {status === 'ordered' && <Button small variant="secondary" onClick={() => patch.mutate({ id, st: 'done' })}>Mark done</Button>}
                <Button small variant="ghost" onClick={() => void remove(r)}>Remove</Button>
              </div>
            </Card></li>)
        })}</ul>}
    </div>
  )
}
